// 远程项目的 @ 引用候选：本地镜像没有远端文件，改向主进程要远端文件索引（优先 rg --files，
// 缺失时退到 find）。成功后缓存到本次运行结束；失败不报错也不阻塞输入，候选为空仍可手打远端路径。
import { useEffect, useState } from 'react';
import type { WorkspaceEntry } from '../../shared/api';
import { errorTitle, showToast } from '../app/toasts';
import { errorText } from '../workspace/store';

export interface RemoteReference {
  key: string;
  title: string;
}

const pending = new Map<string, Promise<RemoteReference[]>>();
const loaded = new Map<string, RemoteReference[]>();
const noLocalFiles: WorkspaceEntry[] = [];
/** 空候选的稳定引用：每次渲染给同一个数组，订阅方不会因为新数组白跑一遍。 */
const noRemoteReferences: RemoteReference[] = [];
/** 已经提示过的目录：同一处失败不反复弹。 */
const failedCwd = new Set<string>();

export function useLocalReferences(cwd: string | null): WorkspaceEntry[] {
  const [result, setResult] = useState<{ cwd: string; files: WorkspaceEntry[] } | null>(null);
  useEffect(() => {
    const api = window.tiAgent?.workspace;
    if (!cwd || !api?.localReferenceFiles) return;
    let live = true;
    let revision = 0;
    let running = false;
    let queued = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      if (!live) return;
      if (running) {
        queued = true;
        return;
      }
      running = true;
      const current = ++revision;
      void api
        .localReferenceFiles(cwd)
        .then((files) => {
          if (live && current === revision) setResult({ cwd, files });
        })
        .catch((error: unknown) => {
          console.error('[workspace] 读取引用候选失败', error);
          // 同一个目录只说一次：候选为空时用户得有提示，不能只留在控制台。
          if (!failedCwd.has(cwd)) {
            failedCwd.add(cwd);
            showToast({
              variant: 'error',
              title: errorTitle.read,
              description: errorText(error),
            });
          }
        })
        .finally(() => {
          running = false;
          if (queued) {
            queued = false;
            load();
          }
        });
    };
    load();
    const unsubscribe = api.onChanged((paths) => {
      const normalized = (value: string) =>
        /^[a-z]:[\\/]/i.test(value) ? value.replaceAll('\\', '/').toLowerCase() : value;
      const root = normalized(cwd).replace(/\/$/, '');
      if (
        !paths.some((path) => normalized(path) === root || normalized(path).startsWith(`${root}/`))
      )
        return;
      clearTimeout(timer);
      timer = setTimeout(load, 300);
    });
    return () => {
      live = false;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [cwd]);
  return result?.cwd === cwd ? result.files : noLocalFiles;
}

export function useRemoteReferences(projectId: string | null): RemoteReference[] {
  // 候选带归属项目：切到另一个远端项目（或新索引还没回来/失败）时，
  // 上一个项目的文件绝不能被当成这个项目的候选列出来。
  const [result, setResult] = useState<{ projectId: string; entries: RemoteReference[] } | null>(
    null,
  );

  useEffect(() => {
    if (!projectId) {
      // 传同一个空数组回去，避免每次渲染都触发一次状态更新。
      setResult((prev) => (prev === null ? prev : null));
      return;
    }
    const cached = loaded.get(projectId);
    if (cached) {
      setResult({ projectId, entries: cached });
      return;
    }
    const workspace = window.tiAgent?.workspace;
    if (!workspace) return;
    let live = true;
    const request = pending.get(projectId) ?? workspace.remoteReferences(projectId);
    pending.set(projectId, request);
    void request.then(
      (items) => {
        loaded.set(projectId, items);
        if (live) setResult({ projectId, entries: items });
      },
      () => {
        // 索引只是便利：失败时留空，不打扰用户。
        pending.delete(projectId);
        if (live) setResult({ projectId, entries: [] });
      },
    );
    return () => {
      live = false;
    };
  }, [projectId]);

  return result?.projectId === projectId ? result.entries : noRemoteReferences;
}

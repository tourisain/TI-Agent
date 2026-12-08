import type {
  ChatApi,
  ChatCommandView,
  ChatMediaView,
  ChatSlashCommand,
  CheckpointRestoreView,
  CheckpointView,
  UncommittedChanges,
} from '../shared/api';
import { invoke, on } from './lib';

export const chat = {
  /** 系统「打开方式」带进来的文件；主进程已经暂存成附件，界面只负责接力。 */
  onOpenDraft: (listener: (views: ChatMediaView[]) => void) => on('chat:open-draft', listener),
  /** 从某一轮分叉出一条新会话（原会话不受影响）。 */
  fork: (sessionId: string, turnId: string) => invoke('chat:fork', sessionId, turnId),
  listTurnChanges: (sessionId: string) => invoke('chat:list-turn-changes', sessionId),
  readTurnChanges: (sessionId: string, turnId: string, includeStats = false) =>
    invoke('chat:read-turn-changes', sessionId, turnId, includeStats),
  readTurnFileChange: (sessionId: string, turnId: string, path: string) =>
    invoke('chat:read-turn-file-change', sessionId, turnId, path),
  readUncommittedChanges: (sessionId: string) => invoke('chat:read-uncommitted-changes', sessionId),
  readUncommittedFileChange: (sessionId: string, path: string) =>
    invoke('chat:read-uncommitted-file-change', sessionId, path),
  listCheckpoints: (sessionId: string) =>
    invoke('chat:list-checkpoints', sessionId) as Promise<CheckpointView[]>,
  previewCheckpoint: (sessionId: string, checkpointId: string) =>
    invoke('chat:preview-checkpoint', sessionId, checkpointId) as Promise<CheckpointRestoreView>,
  restoreCheckpoint: (sessionId: string, checkpointId: string) =>
    invoke('chat:restore-checkpoint', sessionId, checkpointId) as Promise<{ restored: string[] }>,
  uncommittedAvailability: (sessionId: string) =>
    invoke('chat:uncommitted-availability', sessionId) as Promise<
      Pick<UncommittedChanges, 'available' | 'reason'>
    >,
  locateFile: (sessionId: string, path: string) =>
    invoke('chat:locate-file', sessionId, path) as Promise<string>,
  openInVsCode: (sessionId: string, path: string) => invoke('chat:open-in-vscode', sessionId, path),
  stageMedia: (input: { name: string; bytes: ArrayBuffer | Uint8Array }) =>
    invoke('chat:stage-media', input) as Promise<ChatMediaView>,
  pickMedia: () => invoke('chat:pick-media') as Promise<ChatMediaView[]>,
  readMediaPreview: (id: string) => invoke('chat:read-media-preview', id) as Promise<string | null>,
  releaseMedia: (ids: readonly string[]) => invoke('chat:release-media', ids),
  pinDraftMedia: (ids: readonly string[]) => invoke('chat:pin-draft-media', ids),
  listCommands: () => invoke('chat:list-commands') as Promise<ChatCommandView[]>,
  listSessionCommands: (sessionId: string) =>
    invoke('chat:list-session-commands', sessionId) as Promise<ChatSlashCommand[]>,
  saveCommand: (input: { id?: string; name: string; prompt: string }) =>
    invoke('chat:save-command', input) as Promise<ChatCommandView>,
  deleteCommand: (id: string) => invoke('chat:delete-command', id),
  revealFile: (sessionId: string, path: string) => invoke('chat:reveal-file', sessionId, path),
  openFile: (sessionId: string, path: string) => invoke('chat:open-file', sessionId, path),
} satisfies ChatApi;

// SSH 失败归类：认证、DNS、拒绝、路由、超时、指纹、磁盘、会话上限各归各位。
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '', getPath: () => '' },
}));

import {
  classifySshFailure,
  freeKbFromDf,
  isTransientSshFailure,
  sshErrorMessage,
  sshFailure,
  SshFailureError,
} from '../transport';

const result = (stderr: string, code = 255) => ({ code, stdout: Buffer.alloc(0), stderr });

describe('classifySshFailure', () => {
  it('认证、DNS、拒绝、路由、超时各归各位', () => {
    expect(classifySshFailure('root@h: Permission denied (publickey).')).toBe('auth');
    expect(classifySshFailure('Too many authentication failures')).toBe('auth');
    expect(
      classifySshFailure('ssh: Could not resolve hostname foo: Name or service not known'),
    ).toBe('dns');
    expect(classifySshFailure('ssh: connect to host h port 22: Connection refused')).toBe(
      'refused',
    );
    expect(classifySshFailure('ssh: connect to host h port 22: No route to host')).toBe('network');
    expect(classifySshFailure('ssh: connect to host h port 22: Connection timed out')).toBe(
      'timeout',
    );
  });

  it('指纹「变了」比「没确认过」更严重，必须单独归类', () => {
    expect(classifySshFailure('Host key verification failed.')).toBe('host-key');
    expect(
      classifySshFailure('@@@@@@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@@@@@@'),
    ).toBe('host-key-changed');
  });

  it('连上之后的问题：磁盘满与会话上限', () => {
    expect(classifySshFailure('bash: echo: No space left on device')).toBe('disk');
    expect(classifySshFailure('MaxSessions exceeded')).toBe('sessions');
    expect(classifySshFailure('Connection closed by remote host')).toBe('sessions');
  });

  it('归类不了时不硬猜', () => {
    expect(classifySshFailure('something odd happened')).toBe('unknown');
  });
});

describe('重试决策', () => {
  it('只有暂时性失败才重试：拒绝、超时、路由；认证与指纹绝不重试', () => {
    for (const kind of ['refused', 'timeout', 'network'] as const)
      expect(isTransientSshFailure(new SshFailureError(kind, 'x'))).toBe(true);
    for (const kind of ['auth', 'host-key', 'host-key-changed', 'dns', 'disk', 'unknown'] as const)
      expect(isTransientSshFailure(new SshFailureError(kind, 'x'))).toBe(false);
    // 不是分类过的错误（例如 helper 版本不匹配）也不重试。
    expect(isTransientSshFailure(new Error('Connection refused'))).toBe(false);
  });

  it('sshFailure 带出分类与能动手的说明', () => {
    const error = sshFailure(result('ssh: connect to host h port 22: Connection refused'));
    expect(error).toBeInstanceOf(SshFailureError);
    expect(error.kind).toBe('refused');
    expect(error.message).toContain('没有服务在监听');
  });
});

describe('磁盘余量解析', () => {
  it('取 df -Pk 最后一行的第 4 列（可用 KB）', () => {
    expect(freeKbFromDf('/dev/sda1 1024000 900000 124000 88% /\n')).toBe(124_000);
    expect(freeKbFromDf('head\n/dev/sda1 1024000 900000 124000 88% /home/u\n')).toBe(124_000);
  });

  it('读不出来时返回 null，不能当成「磁盘满了」', () => {
    expect(freeKbFromDf('')).toBeNull();
    expect(freeKbFromDf('df: command not found')).toBeNull();
  });
});

describe('sshErrorMessage', () => {
  it('给出能动手的中文说明', () => {
    expect(sshErrorMessage(result('ssh: Could not resolve hostname foo'))).toContain(
      '域名解析失败',
    );
    expect(sshErrorMessage(result('root@h: Permission denied (publickey).'))).toContain('认证失败');
  });

  it('磁盘满与会话上限附上原文第一行', () => {
    const message = sshErrorMessage(result('write error: No space left on device\nmore detail'));
    expect(message).toContain('远端磁盘满了');
    expect(message).toContain('No space left on device');
  });

  it('归类不了就把原文还给用户，不吞掉信息', () => {
    expect(sshErrorMessage(result('weird failure', 7))).toBe('weird failure');
    expect(sshErrorMessage(result('', 7))).toContain('7');
  });
});

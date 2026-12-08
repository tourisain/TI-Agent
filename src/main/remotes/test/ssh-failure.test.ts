// SSH 失败归类：认证、DNS、拒绝、路由、超时、指纹、磁盘、会话上限各归各位。
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '', getPath: () => '' },
}));

import { classifySshFailure, sshErrorMessage } from '../transport';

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

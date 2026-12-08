// 版本号解析：各家输出格式不同，这里按真实样例逐条钉住。
import { describe, expect, it, vi } from 'vitest';

// runtimes.ts 会摸 electron 的 ipcMain，测试只 import 纯函数也要挡掉。
vi.mock('electron', () => ({ ipcMain: { handle: () => {}, removeHandler: () => {} } }));
vi.mock('../ipc', () => ({ checkWorkspaceSender: () => {} }));

import { isBrokenAliasOutput, parseRuntimeVersion } from '../runtimes';

describe('parseRuntimeVersion', () => {
  it('python：Python 3.12.1', () => {
    expect(parseRuntimeVersion('python', 'Python 3.12.1')).toBe('3.12.1');
    expect(parseRuntimeVersion('python', 'Python 3.9.13\r\n')).toBe('3.9.13');
  });

  it('node：v24.22.1 去前缀', () => {
    expect(parseRuntimeVersion('node', 'v24.22.1')).toBe('24.22.1');
  });

  it('java：引号形式与 1.8 老格式都要认', () => {
    expect(parseRuntimeVersion('java', 'openjdk version "21.0.1" 2023-10-17')).toBe('21.0.1');
    expect(parseRuntimeVersion('java', 'java version "1.8.0_301"')).toBe('1.8.0_301');
  });

  it('go：从三段式里取版本', () => {
    expect(parseRuntimeVersion('go', 'go version go1.22.1 windows/amd64')).toBe('1.22.1');
    expect(parseRuntimeVersion('go', 'go version go1.21 linux/amd64')).toBe('1.21');
  });

  it('认不出来或空输出返回 null（调用方据此报「认不出版本」）', () => {
    expect(parseRuntimeVersion('python', '')).toBeNull();
    expect(parseRuntimeVersion('python', 'not a version')).toBeNull();
    expect(parseRuntimeVersion('java', '错误: 找不到或无法加载主类')).toBeNull();
  });
});

// 占位别名：命令「成功执行」却吐提示而不是版本号，不能报成已安装。
describe('isBrokenAliasOutput', () => {
  it('认出微软商店占位和残留执行别名', () => {
    expect(
      isBrokenAliasOutput(
        'Python was not found; run without arguments to install from the Microsoft Store',
      ),
    ).toBe(true);
    // 本机实测：卸载 Python 后残留的 shim 原样输出这句。
    expect(
      isBrokenAliasOutput(
        `No Python at '"C:\\Users\\x\\AppData\\Local\\Programs\\Python\\Python311\\python.exe'`,
      ),
    ).toBe(true);
    expect(isBrokenAliasOutput("'node' 不是内部或外部命令，也不是可运行的程序")).toBe(false);
  });

  it('真正的版本输出不算别名', () => {
    expect(isBrokenAliasOutput('Python 3.12.1')).toBe(false);
    expect(isBrokenAliasOutput('openjdk version "21.0.1" 2023-10-17')).toBe(false);
  });
});

// 纯 node 的探针加载器：把 electron 换成最小桩，再加载打包好的探针。
//
// 探针要用的只是 app.getPath（缓存与数据目录），用不着 Electron 运行时；
// 少一个 GUI 进程，探针在无图形环境与 CI 里也能稳定跑。
const Module = require('node:module');
const { mkdtempSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const dataDir = process.env.TI_PROBE_USERDATA ?? mkdtempSync(join(tmpdir(), 'ti-probe-'));
process.env.TI_PROBE_USERDATA = dataDir;

const original = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron')
    return {
      app: {
        getPath: () => dataDir,
        getVersion: () => '0.0.0',
        setPath: (_name, value) => {
          process.env.TI_PROBE_USERDATA = value;
        },
      },
    };
  return original.call(this, request, ...rest);
};

require(require('node:path').resolve(process.argv[2]));

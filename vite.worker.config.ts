import { builtinModules } from 'node:module';
import { defineConfig } from 'vite';

/**
 * 代码分析 worker 的独立构建。
 *
 * 单独一个配置（而不是主配置多入口）：cjs 模式下多入口会切出共享 chunk，
 * worker 入口的路径就带上了哈希，运行时不好定位。分开打最省事：
 * 主进程与 worker 各自打包一份规则表，规则本身是纯数据，两份不会跑偏。
 */
export default defineConfig({
  envDir: false,
  build: {
    target: 'node24',
    outDir: 'out/main',
    emptyOutDir: false,
    lib: {
      entry: 'src/main/agent/analysis-worker.ts',
      formats: ['cjs'],
      fileName: () => 'analysis-worker.cjs',
    },
    rolldownOptions: {
      external: [...builtinModules, /^node:/],
    },
  },
});

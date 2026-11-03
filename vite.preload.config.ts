import { defineConfig } from 'vite';

export default defineConfig({
  envDir: false,
  build: {
    target: 'chrome152',
    outDir: 'out/preload',
    rollupOptions: {
      // 三个入口：主窗口的 tiAgent API、采集页与结果窗的窄通道。
      input: {
        index: 'src/preload/index.ts',
        capture: 'src/preload/capture.ts',
        peek: 'src/preload/peek.ts',
      },
      external: ['electron'],
      output: {
        format: 'cjs',
        entryFileNames: '[name].cjs',
      },
    },
  },
});

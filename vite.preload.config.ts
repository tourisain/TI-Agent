import { defineConfig } from 'vite';

export default defineConfig({
  envDir: false,
  build: {
    target: 'chrome152',
    outDir: 'out/preload',
    rollupOptions: {
      // 两个入口：主窗口的 tiAgent API，采集页的窄通道。
      input: {
        index: 'src/preload/index.ts',
        capture: 'src/preload/capture.ts',
      },
      external: ['electron'],
      output: {
        format: 'cjs',
        entryFileNames: '[name].cjs',
      },
    },
  },
});

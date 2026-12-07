import { defineConfig } from 'vite';

export default defineConfig({
  envDir: false,
  build: {
    target: 'chrome152',
    outDir: 'out/preload',
    rollupOptions: {
      // 五个入口：主窗口的 tiAgent API，采集页、结果窗、状态条与浏览器各自的窄通道。
      input: {
        index: 'src/preload/index.ts',
        capture: 'src/preload/capture.ts',
        peek: 'src/preload/peek.ts',
        'task-strip': 'src/preload/task-strip.ts',
        browser: 'src/preload/browser.ts',
      },
      external: ['electron'],
      output: {
        format: 'cjs',
        entryFileNames: '[name].cjs',
      },
    },
  },
});

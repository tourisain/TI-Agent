import { defineConfig } from 'vite';

export default defineConfig({
  envDir: false,
  build: {
    target: 'chrome152',
    outDir: 'out/preload',
    rollupOptions: {
      // 六个入口：主窗口的 tiAgent API，采集页、结果窗、状态条、浏览器与截图覆盖层各自的窄通道。
      // 沙箱预加载不能 require 别的文件：每个入口都得是独立产物，不能拆出共享 chunk。
      input: {
        index: 'src/preload/index.ts',
        capture: 'src/preload/capture.ts',
        peek: 'src/preload/peek.ts',
        'task-strip': 'src/preload/task-strip.ts',
        browser: 'src/preload/browser.ts',
        // 键名决定产物名（screen-region.cjs）；源文件不能与键同名，
        // 否则会被打成独立 chunk，沙箱预加载里 require 不到。
        'screen-region-overlay': 'src/preload/screen-region-overlay-bridge.ts',
      },
      external: ['electron'],
      output: {
        format: 'cjs',
        entryFileNames: '[name].cjs',
      },
    },
  },
});

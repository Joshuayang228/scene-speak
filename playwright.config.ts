import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/visual',
  snapshotPathTemplate: '{testDir}/baseline/{projectName}/{arg}{ext}',
  updateSnapshots: 'none',
  workers: 1,
  reporter: 'list',
  expect: { toHaveScreenshot: { animations: 'disabled', maxDiffPixels: 0 } },
  use: {
    channel: 'chromium',
    baseURL: 'http://127.0.0.1:42752',
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  },
  webServer: {
    command: 'vite preview --host 127.0.0.1 --port 42752 --strictPort',
    url: 'http://127.0.0.1:42752',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1080, height: 820 } } },
    { name: 'narrow', use: { viewport: { width: 340, height: 820 } } },
    { name: 'touch', use: { viewport: { width: 390, height: 820 }, hasTouch: true } },
  ],
})

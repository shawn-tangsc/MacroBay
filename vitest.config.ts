import { resolve } from 'node:path'
import { configDefaults } from 'vitest/config'

import { MEASUREMENT_TESTS } from './tools/test-setup/measurementTests'

export default {
  resolve: {
    alias: {
      '@capabilities/data-sources/ui': resolve(__dirname, 'capabilities/data-sources/ui/index.ts'),
      '@capabilities/settings-hub/ui': resolve(__dirname, 'capabilities/settings-hub/ui/index.ts'),
      '@capabilities/event-watch/ui': resolve(__dirname, 'capabilities/event-watch/ui/index.ts'),
      '@capabilities/event-watch/browser': resolve(__dirname, 'capabilities/event-watch/browser.ts'),
      '@capabilities/we-media/ui': resolve(__dirname, 'capabilities/we-media/ui/index.ts'),
      '@capabilities/data-sources/browser': resolve(__dirname, 'capabilities/data-sources/browser.ts'),
      '@platform': resolve(__dirname, 'platform'),
      '@capabilities': resolve(__dirname, 'capabilities'),
      '@products': resolve(__dirname, 'products'),
      '@renderer': resolve(__dirname, 'apps/desktop-shell/src/renderer/src'),
      // 与 electron.vite.config 的 `@resources` 保持一致：渲染层直接引打包用的那张图，不复制。
      '@resources': resolve(__dirname, 'resources'),
      '@avatars': resolve(__dirname, 'assets/avatars'),
      antd: resolve(__dirname, 'apps/desktop-shell/node_modules/antd'),
      dayjs: resolve(__dirname, 'apps/desktop-shell/node_modules/dayjs')
    }
  },
  test: {
    environment: 'node',
    // Session-slot behavior is defined in local wall-clock time; pin the test zone so a UTC
    // CI runner and a developer laptop produce the same assertions.
    env: { TZ: 'Asia/Shanghai' },
    // 组件基座的样式注入会排一次 requestAnimationFrame；node 环境没有它，崩在「换基座」这一步
    // 而不是业务断言上。补一次，供所有线共用（各线自己补就会长出七种写法）。
    setupFiles: [
      resolve(__dirname, 'tools/test-setup/domFramePolyfill.ts'),
      // 临时目录闸门：生产路径必须由 platformCore 先探可写；测试环境统一打开（见该文件注释）。
      resolve(__dirname, 'tools/test-setup/markTempDirectoryVerified.ts'),
      // 源注册表生成物 + 各能力采集端口绑定：测试环境与启动链注入同一份（各用例不再各自 import 生成物）。
      resolve(__dirname, 'tools/test-setup/configureDataSourceRegistry.ts')
    ],
    // 保持 5 秒。把它抬到 15 秒等于关掉今天唯一暴露问题的那盏灯：AppShell 的模块 import 从
    // 2.91 秒涨到 7.63 秒，正是被 5 秒默认值撑出来的；抬到 15 秒之后，同样的增长会静默通过。
    // 慢在「测量」上的用例（资源足迹、真实锁等待）进下面的串行池并自带显式超时，功能断言留在这里。
    testTimeout: 5_000,
    hookTimeout: 5_000,
    // 1269 files on one laptop: running them all at once starves the CPU, and the red set rotates —
    // 15 failures, then 4, then 1, different files each time, every one of them green when run
    // alone. Half the pool is both stable and faster (full suite: 166s green vs 288s with
    // failures), because the suite spends more time thrashing than working above that.
    maxWorkers: '50%',
    projects: [
      {
        extends: true,
        test: {
          name: 'functional',
          // `outputs/` 是可独立运行、独立部署的产物（例如 `outputs/investment-hexagram`）：
          // 它们自带 `node worker/worker.test.mjs` 这样的运行方式，会自己 `process.exit`，
          // 不是本应用的测试。收进测试池只会让整套跑死在别人的收尾上。
          // `release/` 是 gitignored 的打包残留（`release/MacroBay-dir/…` 里带着一份复制进去的
          // 应用与它的 test 文件）；扫描它会把过期的副本当成本仓的用例（2026-12-15 全量即因此多红一个文件）。
          exclude: [...configDefaults.exclude, ...MEASUREMENT_TESTS, 'outputs/**', 'release/**']
        }
      },
      {
        extends: true,
        test: {
          name: 'measurement',
          include: MEASUREMENT_TESTS,
          // 串行：测量型用例要独占机器，否则量的是负载而不是代码。
          fileParallelism: false,
          maxWorkers: 1,
          // 这里的显式上限对应实测：256MiB 足迹用例单跑 16.9 秒、回收用例 39 秒级。
          testTimeout: 120_000,
          hookTimeout: 120_000
        }
      }
    ]
  }
}

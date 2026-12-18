import react from '@vitejs/plugin-react-swc'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

/**
 * data-sources 的渲染层入口只给渲染层：主进程构建解析到它就直接失败，
 * 免得 react / antd / CSS 被悄悄带进主进程 bundle（设计 §3.1.1 / G12）。
 */
function blockDataSourcesUi(): Plugin {
  return {
    name: 'block-data-sources-ui',
    resolveId(id) {
      if (/^@capabilities\/[^/]+\/ui(?:\/|$)/u.test(id)) {
        this.error(`capability renderer entry cannot be imported from the main process: ${id}`)
      }
      return null
    }
  }
}

/**
 * 能力注册表里的 **UI 装载器** 只属于渲染层：主进程读注册表只取声明与名册，
 * 从不挂载卡片/抽屉。这些动态引用若被主进程打包跟着解析，会把 react/antd 与
 * 渲染层依赖拖进主进程 bundle（G12 的同一个理由）。主进程构建里把它们外置，
 * 保持引用形状但不解析目标。
 */
function externalizeCapabilityUiLoaders(): Plugin {
  return {
    name: 'externalize-capability-ui-loaders',
    enforce: 'pre',
    resolveId(id, importer) {
      if (importer === undefined) return null
      if (!/\/capabilities\/generated\/capabilityRegistry\.ts$/.test(importer)) return null
      return /\/ui\//.test(id) ? { id, external: true } : null
    }
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeCapabilityUiLoaders(), externalizeDepsPlugin(), blockDataSourcesUi()],
    resolve: {
      alias: {
        '@platform': resolve(__dirname, 'platform'),
        '@capabilities/event-watch/browser': resolve(__dirname, 'capabilities/event-watch/browser.ts'),
        '@capabilities/data-sources/browser': resolve(__dirname, 'capabilities/data-sources/browser.ts'),
        '@capabilities': resolve(__dirname, 'capabilities'),
        '@products': resolve(__dirname, 'products')
      }
    },
    build: {
      outDir: 'out/main',
      rollupOptions: {
        input: resolve(__dirname, 'apps/desktop-shell/src/main.ts'),
        // Optional runtime deps: resolved by Node at launch, not bundled by Vite.
        external: [
          '@anthropic-ai/claude-agent-sdk',
          '@anthropic-ai/claude-code',
          '@modelcontextprotocol/client',
          '@modelcontextprotocol/client/stdio',
          '@modelcontextprotocol/sdk/client/index.js',
          '@modelcontextprotocol/sdk/client/stdio.js',
          '@modelcontextprotocol/sdk/client/sse.js',
          '@modelcontextprotocol/sdk/client/streamableHttp'
        ],
        output: {
          entryFileNames: 'index.js'
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'out/preload',
      rollupOptions: {
        input: resolve(__dirname, 'platform/desktop/preload/index.ts'),
        output: {
          entryFileNames: 'index.js',
          format: 'cjs'
        }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'apps/desktop-shell/src/renderer'),
    // `@resources` 在 renderer root 之外：dev server 要显式允许读这一段，否则 import 会被挡。
    server: { fs: { allow: [resolve(__dirname)] } },
    plugins: [react()],
    resolve: {
      alias: {
        // 与 tsconfig / vitest 的别名保持一致：`@renderer` = 渲染器源码根（renderer/src）。
        '@renderer': resolve(__dirname, 'apps/desktop-shell/src/renderer/src'),
        '@capabilities/data-sources/ui': resolve(__dirname, 'capabilities/data-sources/ui/index.ts'),
        '@capabilities/event-watch/ui': resolve(__dirname, 'capabilities/event-watch/ui/index.ts'),
        '@capabilities/event-watch/browser': resolve(__dirname, 'capabilities/event-watch/browser.ts'),
        '@capabilities/we-media/ui': resolve(__dirname, 'capabilities/we-media/ui/index.ts'),
        '@capabilities/data-sources/browser': resolve(__dirname, 'capabilities/data-sources/browser.ts'),
        '@platform': resolve(__dirname, 'platform'),
        '@capabilities': resolve(__dirname, 'capabilities'),
        '@products': resolve(__dirname, 'products'),
        // 打包用的图标只有一份：渲染层直接引它，不复制第二份（两份必然有一天不一致）。
        '@resources': resolve(__dirname, 'resources'),
        // 头像素材只有一份（与 `@resources` 同一条理由）：渲染层直接引仓库里那张图，不复制第二份。
        '@avatars': resolve(__dirname, 'assets/avatars'),
        antd: resolve(__dirname, 'apps/desktop-shell/node_modules/antd'),
        dayjs: resolve(__dirname, 'apps/desktop-shell/node_modules/dayjs'),
        'lucide-react': resolve(__dirname, 'apps/desktop-shell/node_modules/lucide-react')
      }
    },
    build: {
      outDir: 'out/renderer',
      rollupOptions: {
        input: resolve(__dirname, 'apps/desktop-shell/src/renderer/index.html')
      }
    }
  }
})

/*
 * 首屏启动预算的实测表在 docs/development/renderer-startup-budget.md（中英双份）：
 * entry 1,536 KB / 52 块，其中 970 KB 是 dev 特有的 react-dom 开发版；
 * 设置子屏、AgentPage、助手页已延后；殿与情报页本来就在产品页动态块里（再切收益为 0）；
 * 还剩 model-service 181 KB 被 AppShell 顶层 hook 静态引用 —— 切它要改数据流，不是加 lazy。
 *
 * 想“顺手切一刀”之前先看那张表，别把同一件事重新量一遍。
 */
import React from 'react'
import { createRoot } from 'react-dom/client'
import 'antd/dist/reset.css'

// Design tokens first: every stylesheet below reads them. Kept as a module import rather than a
// CSS `@import` so the path goes through the `@platform` alias and survives a directory move.
import '@platform/ui/tokens/tokens.css'
// 行内文字动作（句子里的「重试」这类）：属于平台样式层，随 token 一起全局加载。
import '@platform/ui/styles/textAction.css'
// antd 静态方法（确认框、提示消息、通知）在 React 19 下要显式接上渲染器，否则静默不显示。
import { installAntdStaticRender } from '@platform/ui/antd/antdStaticRender'

import { capabilityWindowLoaders } from '@capabilities/generated/capabilityWindowLoaders'
import { productWindowEntries } from '@products/generated/shellRegistry'

import { AppShell } from './shell/AppShell'
import { markRendererBoot } from './shell/bootMarks'
import { markRendererPlatform } from './shell/window/windowPlatform'
import { loadRendererBootModules } from './shell/bootModules'
import { posterWindowRequest, resolvePosterEntry } from './shell/window/posterWindowEntry'
import './styles.css'

/**
 * 平台标记只给样式/窗口分叉用：渲染层拿不到 `process.platform`，读 UA 即可（判定与写入口径
 * 都在 `shell/window/windowPlatform.ts`，CSS 的滚动条/自绘标题栏让位与 React 的窗口按钮读同一处）。
 */
markRendererPlatform()
installAntdStaticRender()
// §11.1.2 ⑧：产品声明的渲染层启动模块（如头像 URL 注册）在壳启动时求值一次。
// 不阻塞首帧；失败只记日志，首页自己等这个 Promise 完成后才出正文/加载态。
void loadRendererBootModules()

const root = createRoot(document.getElementById('root') as HTMLElement)

/**
 * 一次性窗口（主进程要在一张图上渲染某个产品页面时用，第一个就是日报海报）。
 *
 * 约定：`?window=poster&product=<id>&entry=<id>` 选中某个窗口入口，入口组件拿 `{params}`
 * 自己渲染。`entry` 的全局 id 先查能力窗口入口表（`briefing.briefing-poster` 这类，loader
 * 直接解析成组件）；查不到再回落旧的产品窗口入口表（过渡兼容，S3 删除）。`product` 只作为
 * 上下文保留，不参与能力入口的键。这里不认任何产品名，也不 import 产品/能力实现——两张表
 * 都由生成器产出。找不到入口就写失败标记后什么都不画：主进程据此记一次失败，而不是等满 15s
 * 才发现是空窗口。
 */
function markPosterFailure(reason: string): void {
  document.documentElement.dataset.posterState = 'failed'
  document.documentElement.dataset.posterError = reason
}

const posterRequest = posterWindowRequest(new URLSearchParams(window.location.search))

if (posterRequest === null) {
  root.render(
    <React.StrictMode>
      <AppShell />
    </React.StrictMode>
  )
} else {
  const resolution = resolvePosterEntry(posterRequest, capabilityWindowLoaders, productWindowEntries)
  if (resolution.kind === 'not-found') {
    markPosterFailure('entry-not-found')
  } else {
    void resolution.load().then((loaded: unknown) => {
      // 能力入口的表值直接解析成组件；旧产品入口解析成模块，取默认导出。
      const Poster = resolution.kind === 'capability'
        ? loaded
        : (loaded as { default?: unknown }).default
      const isComponent = typeof Poster === 'function'
        || (typeof Poster === 'object' && Poster !== null && '$$typeof' in Poster)
      if (!isComponent) {
        markPosterFailure('entry-has-no-component')
        return
      }
      const Component = Poster as (props: { params: URLSearchParams }) => React.ReactElement | null
      const params = new URLSearchParams(window.location.search)
      root.render(<Component params={params} />)
    }).catch(() => {
      markPosterFailure('entry-load-failed')
    })
  }
}

// 纯观测：两帧之后才算「第一帧已经画到屏幕上」（单帧还在布局之前）。删掉不影响渲染。
// 同一时机移除内联首屏占位：它只负责「别让窗口一片空」，第一帧画出来就该退场。
requestAnimationFrame(() =>
  requestAnimationFrame(() => {
    markRendererBoot('first-frame')
    document.getElementById('boot-splash')?.remove()
  })
)

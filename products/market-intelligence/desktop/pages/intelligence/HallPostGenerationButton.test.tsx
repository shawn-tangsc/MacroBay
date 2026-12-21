// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

import { resolveProductTextKey } from '../../shared/i18n/productTextKey'
import { HallPostGenerationButton } from '@platform/agent-hall/desktop/HallPostGenerationButton'

/**
 * 殿头部「生成帖子」按钮的三条判据（2026-12-18 用户真机：首页那颗是静态 disabled 占位，
 * 殿里这颗在没接线时是 `bridge === undefined → return` 的**静默死按钮**，点了什么都不发生）：
 *
 * 1. **没接线不留死按钮**：`disabled`，且可访问名说清「未接线」——读屏用户听得到为什么点不了；
 * 2. **接了线**：点一下真禁用（不是只换样式），跑完自己恢复可点；
 * 3. **调用失败**：只写殿里那条记录，不弹提示、按钮旁不堆字，按钮恢复可点。
 *
 * 文案一律从产品文案表解析（组件里零字面量），这里也不写死句子。
 */
const KEY = {
  label: 'pages.intelligence.portal.analysisTimeline.postGeneration',
  running: 'pages.intelligence.portal.analysisTimeline.postGenerationRunning',
  notWired: 'pages.intelligence.portal.analysisTimeline.postGenerationNotWired'
} as const

const zh = (key: string): string => resolveProductTextKey('zh-CN', key)
const en = (key: string): string => resolveProductTextKey('en-US', key)

type PostGeneration = () => Promise<Readonly<{ ok: boolean; detail: string; seconds: number }>>

const OK_RESULT = { ok: true, detail: '这是本单的结果', seconds: 3 } as const

let host: HTMLDivElement
let root: Root

const render = (bridge?: Readonly<{ postGeneration: PostGeneration }>, language: 'zh-CN' | 'en-US' = 'zh-CN'): void => {
  ;(window as unknown as { platform?: unknown }).platform = bridge === undefined ? {} : { dsh: bridge }
  act(() => {
    root.render(
      <ShellLanguageProvider language={language}>
        <HallPostGenerationButton
          label={zh(KEY.label)}
          notWiredText={language === 'zh-CN' ? zh(KEY.notWired) : en(KEY.notWired)}
          runningText={language === 'zh-CN' ? zh(KEY.running) : en(KEY.running)}
        />
      </ShellLanguageProvider>
    )
  })
}

const button = (): HTMLButtonElement => host.querySelector('button')!

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  Reflect.deleteProperty(window as unknown as Record<string, unknown>, 'platform')
  vi.restoreAllMocks()
})

/** 一个手动 resolved 的 promise：用来把「运行中」那一刻钉住。 */
const pending = (): Readonly<{ done: () => void; promise: Promise<typeof OK_RESULT> }> => {
  let done!: () => void
  const promise = new Promise<typeof OK_RESULT>((resolve) => { done = () => resolve(OK_RESULT) })
  return { done, promise }
}

describe('the hall post-generation button', () => {
  it('没接线：按钮 disabled，可访问名说清「未接线」（改前红：静默 return，按钮可点却什么也不发生）', () => {
    render(undefined)
    expect(button().disabled).toBe(true)
    expect(button().getAttribute('aria-label')).toBe(zh(KEY.notWired))
    expect(button().textContent).toBe(zh(KEY.label))
    // 英文壳同样是解析出来的那一句，不是中文兜底。
    render(undefined, 'en-US')
    expect(button().getAttribute('aria-label')).toBe(en(KEY.notWired))
    expect(en(KEY.notWired)).toContain('not wired')
  })

  it('没接线：悬停看得到同一个原因（改前红：按钮上没有 title，眼睛只能看见一颗灰按钮）', () => {
    render(undefined)
    expect(button().getAttribute('title')).toBe(zh(KEY.notWired))
    // 读屏名与悬停提示是同一句：不出现「读屏一套、眼睛一套」。
    expect(button().getAttribute('aria-label')).toBe(button().getAttribute('title'))
    render(undefined, 'en-US')
    expect(button().getAttribute('title')).toBe(en(KEY.notWired))
  })

  it('接了线：没有「未接线」这条原因（aria-label 与 title 都不挂）', () => {
    render({ postGeneration: vi.fn(async () => OK_RESULT) })
    expect(button().getAttribute('title')).toBeNull()
    expect(button().getAttribute('aria-label')).toBeNull()
  })

  it('接了线：点击后真禁用（文案切「生成中」），跑完自己恢复可点', async () => {
    const gate = pending()
    const postGeneration = vi.fn(() => gate.promise)
    render({ postGeneration })

    expect(button().disabled).toBe(false)
    expect(button().getAttribute('aria-label')).toBeNull()

    await act(async () => { button().click() })
    expect(postGeneration).toHaveBeenCalledTimes(1)
    expect(button().disabled).toBe(true)
    expect(button().textContent).toBe(zh(KEY.running))

    await act(async () => { gate.done() })
    expect(button().disabled).toBe(false)
    expect(button().textContent).toBe(zh(KEY.label))
  })

  it('调用失败：不弹提示、按钮旁不堆字，按钮恢复可点（结果只进殿里那条记录）', async () => {
    const postGeneration = vi.fn(async () => { throw new Error('bridge blew up') })
    render({ postGeneration })

    await act(async () => { button().click() })
    expect(postGeneration).toHaveBeenCalledTimes(1)
    // 恢复可点，标签就是那颗按钮自己的名字——没有多出来的失败句。
    expect(button().disabled).toBe(false)
    expect(button().textContent).toBe(zh(KEY.label))
    expect(button().getAttribute('aria-label')).toBeNull()
    // 不弹：没有 alert／dialog／antd 的浮层，按钮容器里也只有这一颗按钮。
    expect(document.querySelectorAll('[role="alert"], [role="dialog"], .ant-modal, .ant-message').length).toBe(0)
    const slot = host.querySelector('.mi-analysis-drawer__self-test')
    expect(slot?.children.length).toBe(1)
    expect(slot?.textContent).toBe(zh(KEY.label))
  })
})

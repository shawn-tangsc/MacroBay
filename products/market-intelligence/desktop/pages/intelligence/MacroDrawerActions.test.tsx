// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const client = vi.hoisted(() => ({
  readManualMacroState: vi.fn(),
  startManualMacroRead: vi.fn(),
  pushManualMacroConclusion: vi.fn()
}))
vi.mock('@capabilities/macro-research/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@capabilities/macro-research/ui')>()),
  readManualMacroState: client.readManualMacroState,
  startManualMacroRead: client.startManualMacroRead,
  pushManualMacroConclusion: client.pushManualMacroConclusion
}))

import { MacroDrawerActions } from './MacroDrawerActions'
import { macroDrawerActionsText } from '@capabilities/macro-research/ui'

/**
 * 界面设计点名要钉住的五条（2026-12-07）：
 * ① 可见文案 = 可访问名（中英各一条）；② 进行中禁用 + aria-busy + 平台加载组件；
 * ③ 推送禁用时 DOM 里同时有原因句（只挂 title 即红）；④ 窄档仍显示文字；
 * ⑤ 每个失败码一条独立句子，出现「请稍后重试」即红。
 */
let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  client.readManualMacroState.mockResolvedValue({ busy: false, pushableRunId: null })
  client.startManualMacroRead.mockResolvedValue({ state: 'queued', eventGroupId: 'mi-eg-manual' })
  client.pushManualMacroConclusion.mockResolvedValue({ state: 'accepted', runId: 'mi-ar-1', channelCount: 2 })
})

afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  vi.clearAllMocks()
})

const render = async (locale: 'zh-CN' | 'en-US' = 'zh-CN') => {
  await act(async () => { root.render(createElement(MacroDrawerActions, { locale })) })
  await act(async () => {})
  return container
}

describe('宏观抽屉两个动作', () => {
  it('① 两个按钮的可访问名就是可见文案（中英各一条）', async () => {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const text = macroDrawerActionsText(locale)
      const dom = await render(locale)
      const buttons = [...dom.querySelectorAll('button')]
      const ask = buttons.find(button => button.getAttribute('aria-label') === text.ask)!
      const push = buttons.find(button => button.getAttribute('aria-label') === text.push)!
      expect(ask.textContent).toContain(text.ask)
      expect(push.textContent).toContain(text.push)
    }
  })

  it('② 进行中：禁用 + aria-busy + 平台的加载组件，不是自绘转圈', async () => {
    client.readManualMacroState.mockResolvedValue({ busy: true, pushableRunId: null })
    const dom = await render()
    const ask = dom.querySelector('[data-macro-actions] button') as HTMLButtonElement
    expect(ask.disabled).toBe(true)
    expect(ask.getAttribute('aria-busy')).toBe('true')
    expect(ask.textContent).toContain(macroDrawerActionsText('zh-CN').running)
    // 平台组件自己的类名：自绘的转圈不会有它。
    expect(ask.querySelector('.loading-spinner')).not.toBeNull()
  })

  it('③ 推送禁用时，同位置有可见原因句，不是只挂 title', async () => {
    const text = macroDrawerActionsText('zh-CN')
    const dom = await render()
    const push = [...dom.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === text.push) as HTMLButtonElement
    expect(push.disabled).toBe(true)
    expect(push.getAttribute('title')).toBeNull()
    expect(dom.querySelector('[data-macro-push-reason]')?.textContent).toBe(text.pushEmpty)
  })

  it('④ 窄档仍渲染可见文字：两颗按钮都有文字节点，不入溢出菜单', async () => {
    const dom = await render()
    const text = macroDrawerActionsText('zh-CN')
    for (const label of [text.ask, text.push]) {
      const button = [...dom.querySelectorAll('button')].find(candidate => candidate.getAttribute('aria-label') === label)!
      expect(button.querySelector('span')?.textContent).toBe(label)
    }
    // 没有「更多」这类把文字收起来的口子。
    expect(dom.querySelector('[aria-haspopup="menu"]')).toBeNull()
  })

  it('⑤ 每个失败码一条独立句子，且不出现「请稍后重试」', async () => {
    const text = macroDrawerActionsText('zh-CN')
    const codes = Object.keys(text.failures)
    expect(new Set(codes.map(code => text.failures[code])).size).toBe(codes.length)
    for (const sentence of Object.values(text.failures)) expect(sentence).not.toContain('请稍后重试')
    // 失败落屏：按钮回可点，动作行下有具名原因 + 行内重试。
    client.readManualMacroState.mockResolvedValue({ busy: false, pushableRunId: null })
    client.startManualMacroRead.mockResolvedValue({ state: 'failed', reason: 'macro-input-unavailable' })
    const dom = await render()
    const ask = dom.querySelector('[data-macro-actions] button') as HTMLButtonElement
    await act(async () => { ask.click() })
    const failure = dom.querySelector('[data-macro-failure]')
    expect(failure?.textContent).toContain(text.failures['macro-input-unavailable'])
    expect(failure?.querySelector('button')?.textContent).toBe(text.retry)
    expect(ask.disabled).toBe(false)
    // 英文那套同样零「请稍后重试」。
    expect(Object.values(macroDrawerActionsText('en-US').failures).join(' ')).not.toContain('try again later')
  })
})

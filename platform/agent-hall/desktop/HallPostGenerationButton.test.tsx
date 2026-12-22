// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HallPostGenerationButton } from '@platform/agent-hall/desktop/HallPostGenerationButton'

/**
 * 殿/首页「生成帖子」按钮（2026-12-23 S4-UI 最小原位反馈）：
 * ① 没接线：disabled + 可访问名/title 说清「未接线」；
 * ② 点击 → 提交中禁用；ok===true → 「已提交候选，待巳蛇初读」4 秒后恢复；ok===false/抛错 → 失败句 3 秒后恢复；
 * ③ 不弹窗/不浮层/按钮旁不堆字、不显示候选 id 或 detail；屏读 role=status aria-live 播同句；
 * ④ 卸载/再点前清计时器；不用 interval；焦点留在按钮。
 */
const TEXT = {
  'zh-CN': {
    label: '生成帖子', running: '生成中…', notWired: '未接线，先接入 DSH',
    submitted: '已提交候选，待巳蛇初读', failed: '提交失败，稍后再试'
  },
  'en-US': {
    label: 'Generate post', running: 'Generating…', notWired: 'not wired yet',
    submitted: 'Candidate submitted', failed: 'Could not submit'
  }
} as const

type PostGeneration = () => Promise<Readonly<{ ok: boolean; detail: string; seconds: number }>>

const OK_RESULT = { ok: true, detail: '这是本单的结果 候选 id：cand-secret', seconds: 3 } as const
const BAD_RESULT = { ok: false, detail: '失败细节 cand-secret', seconds: 0 } as const

let host: HTMLDivElement
let root: Root

const render = (bridge?: Readonly<{ postGeneration: PostGeneration }>, language: 'zh-CN' | 'en-US' = 'zh-CN'): void => {
  ;(window as unknown as { platform?: unknown }).platform = bridge === undefined ? {} : { dsh: bridge }
  const text = TEXT[language]
  act(() => {
    root.render(
      <HallPostGenerationButton
        failedText={text.failed}
        label={text.label}
        notWiredText={text.notWired}
        runningText={text.running}
        submittedText={text.submitted}
      />
    )
  })
}

const button = (): HTMLButtonElement => host.querySelector('button')!
const statusNode = (): HTMLElement => host.querySelector('[role="status"]')!

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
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
  it('没接线：按钮 disabled，可访问名与 title 都说清「未接线」', () => {
    render(undefined)
    expect(button().disabled).toBe(true)
    expect(button().getAttribute('aria-label')).toBe(TEXT['zh-CN'].notWired)
    expect(button().getAttribute('title')).toBe(TEXT['zh-CN'].notWired)
    expect(button().textContent).toBe(TEXT['zh-CN'].label)
    render(undefined, 'en-US')
    expect(button().getAttribute('aria-label')).toBe(TEXT['en-US'].notWired)
    expect(button().getAttribute('title')).toBe(TEXT['en-US'].notWired)
  })

  it('接了线：没有「未接线」这条原因（aria-label 与 title 都不挂）', () => {
    render({ postGeneration: vi.fn(async () => OK_RESULT) })
    expect(button().getAttribute('title')).toBeNull()
    expect(button().getAttribute('aria-label')).toBeNull()
    expect(button().disabled).toBe(false)
  })

  it('点击 → 提交中禁用 + running 文案；成功 → 已提交句禁用，4 秒后恢复可点', async () => {
    vi.useFakeTimers()
    const gate = pending()
    const postGeneration = vi.fn(() => gate.promise)
    render({ postGeneration })

    await act(async () => { button().click() })
    expect(postGeneration).toHaveBeenCalledTimes(1)
    expect(button().disabled).toBe(true)
    expect(button().textContent).toBe(TEXT['zh-CN'].running)

    await act(async () => { gate.done() })
    expect(button().disabled).toBe(true)
    expect(button().textContent).toBe(TEXT['zh-CN'].submitted)
    // 候选 id / detail 不上屏。
    expect(host.textContent).not.toContain('cand-secret')

    await act(async () => { vi.advanceTimersByTime(3_999) })
    expect(button().disabled).toBe(true)
    expect(button().textContent).toBe(TEXT['zh-CN'].submitted)

    await act(async () => { vi.advanceTimersByTime(1) })
    expect(button().disabled).toBe(false)
    expect(button().textContent).toBe(TEXT['zh-CN'].label)
  })

  it('失败（ok===false）：显示失败句禁用，3 秒后恢复；不显示 detail', async () => {
    vi.useFakeTimers()
    render({ postGeneration: vi.fn(async () => BAD_RESULT) })
    await act(async () => { button().click() })
    expect(button().disabled).toBe(true)
    expect(button().textContent).toBe(TEXT['zh-CN'].failed)
    expect(host.textContent).not.toContain('cand-secret')

    await act(async () => { vi.advanceTimersByTime(2_999) })
    expect(button().disabled).toBe(true)
    await act(async () => { vi.advanceTimersByTime(1) })
    expect(button().disabled).toBe(false)
    expect(button().textContent).toBe(TEXT['zh-CN'].label)
  })

  it('抛错同样按失败反馈（3 秒），不弹提示', async () => {
    vi.useFakeTimers()
    render({ postGeneration: vi.fn(async () => { throw new Error('bridge blew up') }) })
    await act(async () => { button().click() })
    expect(button().disabled).toBe(true)
    expect(button().textContent).toBe(TEXT['zh-CN'].failed)
    expect(document.querySelectorAll('[role="alert"], [role="dialog"], .ant-modal, .ant-message').length).toBe(0)
    await act(async () => { vi.advanceTimersByTime(3_000) })
    expect(button().disabled).toBe(false)
  })

  it('屏读：role=status aria-live=polite 隐藏节点播同句；不弹窗/不浮层/按钮旁不堆字', async () => {
    vi.useFakeTimers()
    render({ postGeneration: vi.fn(async () => OK_RESULT) })
    expect(statusNode().getAttribute('aria-live')).toBe('polite')
    expect(statusNode().textContent).toBe('')

    await act(async () => { button().click() })
    await act(async () => { vi.advanceTimersByTime(0) })
    expect(statusNode().textContent).toBe(TEXT['zh-CN'].submitted)

    // 容器里只有按钮 + 读屏状态节点；没有弹窗/浮层；异常提示类节点为 0。
    const slot = host.querySelector('.mi-analysis-drawer__self-test')
    expect(slot?.children.length).toBe(2)
    expect(slot?.children[0]?.tagName).toBe('BUTTON')
    expect(slot?.children[1]?.getAttribute('role')).toBe('status')
    expect(document.querySelectorAll('[role="alert"], [role="dialog"], .ant-modal, .ant-message').length).toBe(0)

    await act(async () => { vi.advanceTimersByTime(4_000) })
    expect(statusNode().textContent).toBe('')
  })

  it('卸载清掉计时器；不用 interval', async () => {
    vi.useFakeTimers()
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
    const gate = pending()
    render({ postGeneration: vi.fn(() => gate.promise) })
    await act(async () => { button().click() })
    await act(async () => { gate.done() })
    // 本组件挂的那个 4 秒反馈计时器（与 antd 自身可能的短定时器区分开）。
    const feedback = setTimeoutSpy.mock.results
      .map((result, index) => ({ result, delay: setTimeoutSpy.mock.calls[index]?.[1] }))
      .find((entry) => entry.delay === 4_000)
    const feedbackId = feedback?.result.type === 'return' ? feedback.result.value : undefined
    expect(feedbackId).toBeDefined()
    act(() => root.unmount())
    expect(clearTimeoutSpy.mock.calls.map((call) => call[0])).toContain(feedbackId)
    // 重建 root 供 afterEach 卸载。
    root = createRoot(host)
  })

  it('恢复可点后可以再点一次；每次只挂一个计时器，焦点回到按钮', async () => {
    vi.useFakeTimers()
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
    const postGeneration = vi.fn(async () => OK_RESULT)
    render({ postGeneration })
    button().focus()
    await act(async () => { button().click() })
    await act(async () => { vi.advanceTimersByTime(0) })
    expect(button().disabled).toBe(true)
    await act(async () => { vi.advanceTimersByTime(4_000) })
    expect(button().disabled).toBe(false)
    expect(document.activeElement).toBe(button())
    expect(vi.getTimerCount()).toBe(0)

    await act(async () => { button().click() })
    await act(async () => { vi.advanceTimersByTime(0) })
    expect(postGeneration).toHaveBeenCalledTimes(2)
    // 不使用周期定时器；第二次点击后同样 4 秒恢复（不会叠加两个计时器导致提前/重复恢复）。
    expect(setIntervalSpy).not.toHaveBeenCalled()
    await act(async () => { vi.advanceTimersByTime(4_000) })
    expect(button().disabled).toBe(false)
    expect(button().textContent).toBe(TEXT['zh-CN'].label)
  })

  it('英文壳：成功/失败句用调用方解析的英文，不是中文兜底', async () => {
    vi.useFakeTimers()
    render({ postGeneration: vi.fn(async () => OK_RESULT) }, 'en-US')
    await act(async () => { button().click() })
    await act(async () => { vi.advanceTimersByTime(0) })
    expect(button().textContent).toBe(TEXT['en-US'].submitted)
    expect(statusNode().textContent).toBe(TEXT['en-US'].submitted)
  })
})

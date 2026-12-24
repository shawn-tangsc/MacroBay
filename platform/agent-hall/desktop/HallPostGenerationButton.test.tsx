// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HallPostGenerationButton } from '@platform/agent-hall/desktop/HallPostGenerationButton'

/**
 * 殿/首页「生成帖子」按钮（2026-12-24 手动触发挑选，4fc4a28 定稿）：
 * ① 没接线（桥没连上或 code=not-wired）：disabled + 可访问名/title 说清「未接线」；
 * ② 点击 → AntD loading 环 + 正在按评分生成；按 code 显示 handed→started(4s)/scoring(3s)/empty(4s)/unreadable(3s)/busy(4s)/failed(3s)；
 * ③ 不弹窗/不浮层/按钮旁不堆字、不显示 detail/候选 id；role=status 播 running 与结果句、回 idle 清空；
 * ④ 卸载/再点前清计时器；不用 interval；焦点留在按钮。
 */
const TEXT = {
  'zh-CN': {
    label: '生成帖子', running: '正在按评分生成', notWired: '未接线，先接入 DSH',
    started: '已开始生成', scoring: '候选还在评分，稍后再试', empty: '现在没有可选的素材',
    unreadable: '读不到候选池，稍后再试', busy: '上一单还在处理，稍后再试', failed: '没开始生成，稍后再试'
  },
  'en-US': {
    label: 'Generate post', running: 'Starting with the top score', notWired: 'not wired yet',
    started: 'Generation started', scoring: 'Candidates are still being scored · try again later',
    empty: 'No candidate is selectable right now',
    unreadable: "Couldn't read the candidate pools · try again later",
    busy: 'Still processing the last post · try again later', failed: "Couldn't start generation · try again later"
  }
} as const

type Result = Readonly<{ ok: boolean; code: string; detail?: string }>
type PostGeneration = () => Promise<Result>
let host: HTMLDivElement
let root: Root

const render = (bridge?: Readonly<{ postGeneration: PostGeneration }>, language: 'zh-CN' | 'en-US' = 'zh-CN'): void => {
  ;(window as unknown as { platform?: unknown }).platform = bridge === undefined ? {} : { dsh: bridge }
  const text = TEXT[language]
  act(() => {
    root.render(
      <HallPostGenerationButton
        busyText={text.busy}
        failedText={text.failed}
        startedText={text.started}
        scoringText={text.scoring}
        label={text.label}
        notWiredText={text.notWired}
        poolEmptyText={text.empty}
        runningText={text.running}
        unreadableText={text.unreadable}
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

describe('the hall post-generation button', () => {
  it('没接线（桥未挂）：disabled，可访问名与 title 说清未接线', () => {
    render(undefined)
    expect(button().disabled).toBe(true)
    expect(button().getAttribute('aria-label')).toBe(TEXT['zh-CN'].notWired)
    expect(button().getAttribute('title')).toBe(TEXT['zh-CN'].notWired)
    expect(button().textContent).toBe(TEXT['zh-CN'].label)
  })

  it('接了线：没有未接线原因，可点', () => {
    render({ postGeneration: vi.fn(async () => ({ ok: true, code: 'handed', detail: 'secret' })) })
    expect(button().getAttribute('title')).toBeNull()
    expect(button().getAttribute('aria-label')).toBeNull()
    expect(button().disabled).toBe(false)
  })

  it('点击 → loading 环 + running 文案/屏读；handed 映射 started 禁用 4 秒后恢复并回焦、清空屏读', async () => {
    vi.useFakeTimers()
    let resolve!: (value: Result) => void
    const postGeneration = vi.fn(() => new Promise<Result>((done) => { resolve = done }))
    render({ postGeneration })
    button().focus()
    await act(async () => { button().click() })
    expect(postGeneration).toHaveBeenCalledTimes(1)
    expect(button().disabled).toBe(true)
    expect(button().classList.contains('ant-btn-loading')).toBe(true)
    expect(button().textContent).toContain(TEXT['zh-CN'].running)
    expect(statusNode().textContent).toBe(TEXT['zh-CN'].running)

    await act(async () => { resolve({ ok: true, code: 'handed', detail: 'cand-secret' }) })
    expect(button().disabled).toBe(true)
    expect(button().textContent).toContain(TEXT['zh-CN'].started)
    expect(statusNode().textContent).toBe(TEXT['zh-CN'].started)
    expect(host.textContent).not.toContain('cand-secret')
    await act(async () => { vi.advanceTimersByTime(3_999) })
    expect(button().disabled).toBe(true)
    await act(async () => { vi.advanceTimersByTime(1) })
    expect(button().disabled).toBe(false)
    expect(button().textContent).toBe(TEXT['zh-CN'].label)
    expect(statusNode().textContent).toBe('')
    expect(document.activeElement).toBe(button())
  })

  it('scoring 3 秒 / empty 4 秒 / unreadable 3 秒 / busy 4 秒 / failed 3 秒各回对应句，不读 detail', async () => {
    vi.useFakeTimers()
    const cases: Array<{ code: string; text: string; ms: number }> = [
      { code: 'empty', text: TEXT['zh-CN'].empty, ms: 4_000 },
      { code: 'scoring', text: TEXT['zh-CN'].scoring, ms: 3_000 },
      { code: 'unreadable', text: TEXT['zh-CN'].unreadable, ms: 3_000 },
      { code: 'busy', text: TEXT['zh-CN'].busy, ms: 4_000 },
      { code: 'failed', text: TEXT['zh-CN'].failed, ms: 3_000 }
    ]
    for (const entry of cases) {
      act(() => root.unmount())
      root = createRoot(host)
      render({ postGeneration: vi.fn(async () => ({ ok: false, code: entry.code, detail: 'secret' })) })
      await act(async () => { button().click() })
      await act(async () => { vi.advanceTimersByTime(0) })
      expect(button().textContent).toContain(entry.text)
      expect(statusNode().textContent).toBe(entry.text)
      expect(host.textContent).not.toContain('secret')
      await act(async () => { vi.advanceTimersByTime(entry.ms - 1) })
      expect(button().disabled).toBe(true)
      await act(async () => { vi.advanceTimersByTime(1) })
      expect(button().disabled).toBe(false)
    }
  })

  it('抛错按 failed（3 秒），不弹提示', async () => {
    vi.useFakeTimers()
    render({ postGeneration: vi.fn(async () => { throw new Error('bridge blew up') }) })
    await act(async () => { button().click() })
    expect(button().textContent).toContain(TEXT['zh-CN'].failed)
    expect(document.querySelectorAll('[role="alert"], [role="dialog"], .ant-modal, .ant-message').length).toBe(0)
    await act(async () => { vi.advanceTimersByTime(3_000) })
    expect(button().disabled).toBe(false)
  })

  it('回执 code=not-wired：按钮常驻禁用并挂未接线原因，不再可点', async () => {
    vi.useFakeTimers()
    render({ postGeneration: vi.fn(async () => ({ ok: false, code: 'not-wired' })) })
    await act(async () => { button().click() })
    await act(async () => { vi.advanceTimersByTime(0) })
    expect(button().disabled).toBe(true)
    expect(button().getAttribute('aria-label')).toBe(TEXT['zh-CN'].notWired)
    expect(button().getAttribute('title')).toBe(TEXT['zh-CN'].notWired)
    expect(button().textContent).toBe(TEXT['zh-CN'].label)
  })

  it('不弹窗/不浮层/旁不堆字；容器只有按钮 + 读屏状态节点', async () => {
    vi.useFakeTimers()
    render({ postGeneration: vi.fn(async () => ({ ok: true, code: 'handed' })) })
    expect(statusNode().getAttribute('aria-live')).toBe('polite')
    await act(async () => { button().click() })
    await act(async () => { vi.advanceTimersByTime(0) })
    const slot = host.querySelector('.mi-analysis-drawer__self-test')
    expect(slot?.children.length).toBe(2)
    expect(slot?.children[0]?.tagName).toBe('BUTTON')
    expect(slot?.children[1]?.getAttribute('role')).toBe('status')
    expect(document.querySelectorAll('[role="alert"], [role="dialog"], .ant-modal, .ant-message').length).toBe(0)
  })

  it('卸载清计时器；恢复后再点每次只挂一个；不用 interval', async () => {
    vi.useFakeTimers()
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    const postGeneration = vi.fn(async () => ({ ok: true, code: 'handed' }))
    render({ postGeneration })
    await act(async () => { button().click() })
    await act(async () => { vi.advanceTimersByTime(0) })
    const feedback = setTimeoutSpy.mock.results
      .map((result, index) => ({ result, delay: setTimeoutSpy.mock.calls[index]?.[1] }))
      .find((entry) => entry.delay === 4_000)
    const feedbackId = feedback?.result.type === 'return' ? feedback.result.value : undefined
    expect(feedbackId).toBeDefined()
    act(() => root.unmount())
    expect(clearTimeoutSpy.mock.calls.map((call) => call[0])).toContain(feedbackId)
    root = createRoot(host)
    render({ postGeneration })
    await act(async () => { button().click() })
    await act(async () => { vi.advanceTimersByTime(4_000) })
    await act(async () => { button().click() })
    await act(async () => { vi.advanceTimersByTime(0) })
    expect(postGeneration).toHaveBeenCalledTimes(3)
    expect(setIntervalSpy).not.toHaveBeenCalled()
  })

  it('英文壳：running/结果句用调用方解析的英文', async () => {
    vi.useFakeTimers()
    let resolve!: (value: Result) => void
    render({ postGeneration: vi.fn(() => new Promise<Result>((done) => { resolve = done })) }, 'en-US')
    await act(async () => { button().click() })
    expect(statusNode().textContent).toBe(TEXT['en-US'].running)
    await act(async () => { resolve({ ok: true, code: 'handed' }) })
    expect(button().textContent).toContain(TEXT['en-US'].started)
    expect(statusNode().textContent).toBe(TEXT['en-US'].started)
  })
})

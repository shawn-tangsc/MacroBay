// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import { analysisTimelineRefreshPolicy } from './analysisTimelineRefreshPolicy'
import { AnalysisRequestStatusNote, type AnalysisRequestStatusNoteText } from './AnalysisRequestStatusNote'
import { useAnalysisRequestState } from './useAnalysisRequestState'

/**
 * 「一次请求结束之后，界面上有没有一句话」。
 *
 * 两条都对着 2026-12-09 的真机事故：读者点了「立即分析」，运行其实成功了
 * （14:40:10 发起、14:41:03 发布），但屏幕上是转圈消失、按钮恢复、什么都没有——
 * 因为成功态当时被折成 `idle`，而提示行在 `idle` 时不渲染。
 * 同一形状的第二个洞：列表空着时 `still-running` / `already-available` 也返回 null。
 */
const text: AnalysisRequestStatusNoteText = productText['zh-CN'].pages.intelligence.portal.analysisTimeline

const noteOf = (requestState: Parameters<typeof AnalysisRequestStatusNote>[0]['requestState'], hasEntries: boolean): string =>
  renderToStaticMarkup(createElement(AnalysisRequestStatusNote, { requestState, hasEntries, listStale: false, text }))

let root: Root | undefined
let container: HTMLElement | undefined
afterEach(() => {
  if (root) act(() => root?.unmount())
  container?.remove()
  root = undefined
  container = undefined
  vi.useRealTimers()
})

describe('the line a finished request leaves on screen', () => {
  it('says the analysis was published, instead of going quiet', () => {
    // 成功必须有句子：这一档此前不存在，`idle` 又什么都不渲染。
    expect(noteOf('published', true)).toContain(text.analysisPublished)
    expect(noteOf('published', false)).toContain(text.analysisPublished)
  })

  it('speaks up even when the list is empty', () => {
    // 空列表点「立即分析」：以前 `hasEntries === false` 这两档直接返回 null，等于没反应。
    expect(noteOf('still-running', false)).toContain(text.analysisStillRunning)
    expect(noteOf('already-available', false)).toContain(text.analysisRefreshAlreadyAvailable)
    // 有记录时照旧说同一句话（不是两套文案）。
    expect(noteOf('still-running', true)).toContain(text.analysisStillRunning)
  })

  it('still says nothing when there is nothing to say', () => {
    // 静默只留给「确实没有状态」：`idle` 且列表不旧。
    expect(noteOf('idle', false)).toBe('')
  })

  it('非失败终态（stale/skipped/cancelled/superseded）不套「这次没跑成，可点重新分析」', () => {
    // 时间轴由尝试行的中性 status 行说，这里不重复；首页这一行是唯一入口，说中性的「上次分析未发布」。
    expect(noteOf('not-published', false)).toBe('')
    const standalone = renderToStaticMarkup(createElement(AnalysisRequestStatusNote, {
      requestState: 'not-published', hasEntries: false, listStale: false, standalone: true, text
    }))
    expect(standalone).toContain(text.attemptFailed)
    expect(standalone).not.toContain(text.analysisRefreshFailed)
  })

  it('retires the published line after the note window, so it does not hang there forever', async () => {
    vi.useFakeTimers()
    let state: string | undefined
    function Probe(): React.ReactElement {
      const [requestState, setRequestState] = useAnalysisRequestState(analysisTimelineRefreshPolicy.publishedNoteMs)
      state = requestState
      return createElement('button', { onClick: () => setRequestState('published') }, 'go')
    }
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root?.render(createElement(Probe)))
    expect(state).toBe('idle')
    await act(async () => { container!.querySelector('button')!.click() })
    expect(state).toBe('published')
    // 窗口内还在说「已发布」。
    await act(async () => { vi.advanceTimersByTime(analysisTimelineRefreshPolicy.publishedNoteMs - 1) })
    expect(state).toBe('published')
    // 过了窗口自动退场，回到 idle——不留一行字永久说「刚刚发布」。
    await act(async () => { vi.advanceTimersByTime(2) })
    expect(state).toBe('idle')
  })

  it('does not overwrite a newer state when the note expires', async () => {
    // 退场用函数式更新：期间读者又点了一次（loading），计时器到点不许把 loading 盖成 idle。
    vi.useFakeTimers()
    let state: string | undefined
    function Probe(): React.ReactElement {
      const [requestState, setRequestState] = useAnalysisRequestState(analysisTimelineRefreshPolicy.publishedNoteMs)
      state = requestState
      return createElement('button', { onClick: () => setRequestState('loading') }, 'again')
    }
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root?.render(createElement(Probe)))
    // 先进入 published（第一次点击另一条路）：直接设，再在窗口内改成 loading。
    await act(async () => { container!.querySelector('button')!.click() })
    expect(state).toBe('loading')
    await act(async () => { vi.advanceTimersByTime(analysisTimelineRefreshPolicy.publishedNoteMs + 2) })
    expect(state).toBe('loading')
  })
})

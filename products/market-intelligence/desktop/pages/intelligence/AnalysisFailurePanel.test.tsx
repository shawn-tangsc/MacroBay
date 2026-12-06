// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { MarketAnalysisTimelineDetail } from '../../shared/ipc/marketAnalysisTimelineClient'
import { AnalysisFailurePanel, analysisFailureReasonSentence, type AnalysisFailurePanelText } from './AnalysisFailurePanel'

/**
 * 失败详情里读者要的三件事（用户 2026-11-30）：
 * 1. **具名原因**——按 detail 分档：段落级、顶层键级、规则码、没有记录，四种说法各不相同；
 * 2. **打开这次会话**——点下去调的是宿主给的那一个回调（与成功行同一个），不自己写跳转；
 * 3. **看模型原始输出**——默认收起，展开才读；读出来的内容已经脱敏。
 */
const text: AnalysisFailurePanelText = {
  title: '失败原因',
  sections: { knownFacts: '事实引用' },
  shapeSection: '模型把「{section}」这一块的字段写错了。这一块要求这些键：{keys}',
  shapeSectionNoKeys: '模型把「{section}」这一块写错了。',
  shapeTopLevel: '模型输出的顶层字段不对：{details}',
  missing: '缺 {keys}',
  extra: '多了 {keys}',
  code: '失败原因：{code}',
  notRecorded: '这次没有记录失败原因（旧版本运行）',
  details: { 'http-429': '模型服务限流（429），这次没跑完。' },
  dialogue: {
    template: '{question}：{reason}。',
    unknownQuestion: '这次盘口分析的某一问',
    unknownReason: '没有拿到可用的回答',
    questions: { previous: '第一问（过去 8 小时怎么走）', plan: '第四问（怎么做）' },
    reasons: { timeout: '没等到回答（超时）', 'number-not-traced': '写到的数字在本次快照里找不到出处', 'plan-contains-number': '写了具体数字；盘口建议只给动作，不给点位' }
  },
  sessionEntry: { open: '打开这次会话', aria: '打开这次分析的会话', notOpened: '这次没有打开这条会话', loading: '正在确认会话…' },
  rawOutput: {
    title: '模型原始输出',
    loading: '正在读取…',
    empty: '这次没有留下模型输出',
    absent: '这次调用没有留下输出',
    corrupt: '这段输出读不出来（归档损坏）',
    withheld: '这段输出被扣下了（可能含凭据）',
    truncated: '只显示前 {count} 个字符',
    redacted: '原文里有凭据，已替换成 [REDACTED]',
    call: '第 {n} 次调用',
    unreadable: '这次运行的输出读不到',
    retry: '重试'
  }
}

const runBase = {
  id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial' as const, status: 'invalid-output' as const,
  asOf: '2026-11-30T00:00:00.000Z', dataCutoff: '2026-11-30T00:00:00.000Z', evidenceCount: 3, change: null
}

let root: Root | undefined
const flush = async (): Promise<void> => {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
}

async function render(run: Partial<Omit<typeof runBase, 'status'>> & {
  status?: MarketAnalysisTimelineDetail['run']['status']
  failureDetailCode?: string
}, overrides: {
  loadSession?: () => Promise<{ state: 'available'; sessionId: string } | { state: 'none' }>
  loadRawOutput?: () => Promise<import('../../shared/ipc/marketAnalysisFailureClient').AnalysisRunRawOutputRead>
  onOpenSession?: (sessionId: string) => void
} = {}): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root?.render(createElement(AnalysisFailurePanel, {
    run: { ...runBase, ...run },
    text,
    loadSession: overrides.loadSession ?? (async () => ({ state: 'available' as const, sessionId: 'session-1' })),
    loadRawOutput: overrides.loadRawOutput ?? (async () => ({ state: 'available' as const, calls: [] })),
    ...(overrides.onOpenSession === undefined ? {} : { onOpenSession: overrides.onOpenSession })
  })))
  await flush()
  return container
}

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

describe('AnalysisFailurePanel', () => {
  it('names the section and the keys it required, in reader words', async () => {
    const container = await render({ failureDetailCode: 'shape:knownFacts' })
    expect(container.textContent).toContain('事实引用')
    expect(container.textContent).toContain('factId')
    expect(container.textContent).toContain('statement')
    // 不把内部段落名当人话印出来。
    expect(container.textContent).not.toContain('shape:')
  })

  it('lists which top-level keys were missing', async () => {
    const container = await render({ failureDetailCode: 'shape:top-level:missing-knownFacts,missing-scenarios' })
    expect(container.textContent).toContain('缺 knownFacts、scenarios')
  })

  it('gives a rule code as a code and a provider detail in a sentence', async () => {
    const rule = await render({ failureDetailCode: 'fact-evidence-mismatch', status: 'failed' })
    expect(rule.textContent).toContain('失败原因：fact-evidence-mismatch')
    const provider = await render({ failureDetailCode: 'http-429' })
    expect(provider.textContent).toContain('模型服务限流（429），这次没跑完。')
  })

  it('says that nothing was recorded instead of leaving a blank line', async () => {
    const container = await render({})
    expect(container.textContent).toContain('这次没有记录失败原因（旧版本运行）')
    expect(container.textContent).not.toContain('失败原因：')
  })

  it('opens the same session callback the success row uses', async () => {
    const openSession = vi.fn()
    const container = await render({}, { onOpenSession: openSession })
    const button = [...container.querySelectorAll('button')].find(node => node.textContent?.includes('打开这次会话'))
    expect(button).toBeDefined()
    await act(async () => button?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(openSession).toHaveBeenCalledWith('session-1')
  })

  it('says so when the session cannot be found, instead of hiding the line', async () => {
    const container = await render({}, { loadSession: async () => ({ state: 'none' as const }) })
    expect(container.textContent).toContain('这次没有打开这条会话')
  })

  it('keeps the raw output collapsed until the reader asks for it, then shows it redacted', async () => {
    const loadRawOutput = vi.fn(async () => ({
      state: 'available' as const,
      calls: [{ callIndex: 1, callKind: 'initial', outputStatus: 'answered', state: 'available' as const, text: '{"note":"[REDACTED]"}', redacted: true, truncated: false }]
    }))
    const container = await render({}, { loadRawOutput })
    // 默认收起：第一次打开之前一次都不读。
    expect(loadRawOutput).not.toHaveBeenCalled()
    expect(container.textContent).not.toContain('[REDACTED]')
    const header = container.querySelector('.ant-collapse-header')
    expect(header).not.toBeNull()
    await act(async () => header?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    await flush()
    expect(loadRawOutput).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('[REDACTED]')
    expect(container.textContent).toContain('原文里有凭据')
  })
})

/**
 * 2026-12-06 19:2x 真机：第一问超时，详情里原样显示 `dialogue-previous:timeout`，
 * 粗码还说「模型输出格式不符合要求」。判据：这句话是人话，且不许出现内部拼接。
 */
describe('盘口五问的失败原因', () => {
  it('turns dialogue-previous:timeout into a sentence about question one, never the raw code', () => {
    const sentence = analysisFailureReasonSentence(text, 'dialogue-previous:timeout')
    expect(sentence).toBe('第一问（过去 8 小时怎么走）：没等到回答（超时）。')
    expect(sentence).not.toContain('dialogue-')
    expect(sentence).not.toContain(':timeout')
  })

  it('falls back to plain words when the question or the reason is not in the table', () => {
    expect(analysisFailureReasonSentence(text, 'dialogue-chip:weird-code'))
      .toBe('这次盘口分析的某一问：没有拿到可用的回答。')
  })
})

describe('第四问的两种失败', () => {
  it('says the plan wrote a number, naming question four', () => {
    expect(analysisFailureReasonSentence(text, 'dialogue-plan:plan-contains-number'))
      .toBe('第四问（怎么做）：写了具体数字；盘口建议只给动作，不给点位。')
  })

  it('says the number in question four has no source in this snapshot', () => {
    expect(analysisFailureReasonSentence(text, 'dialogue-plan:number-not-traced'))
      .toBe('第四问（怎么做）：写到的数字在本次快照里找不到出处。')
  })
})

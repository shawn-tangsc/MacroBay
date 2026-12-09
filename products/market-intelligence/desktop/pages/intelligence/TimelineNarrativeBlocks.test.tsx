// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineViews'
import { TimelineRowBody } from './TimelineNarrativeBlocks'
import { composeTriggerNote } from './AnalysisConclusionSessionNarrative'

/**
 * 时间轴那一条的正文（用户 2026-12-07 发火两次之后定的）：
 *
 * 1. **四段各自成块**（结论 / 论据 / 判断 / 操作建议），段间空行——不是一句话、也不是连排一坨；
 * 2. **正文不带标签词**（不写「结论：」「论据：」），结构靠顺序与空行；
 * 3. 读数触发时最前面一句「刚刚触发」（手动没有）；芯片**单独一行**。
 *
 * 判据按段落开头断，不对全文禁词：正文里正常提到「判断」不算违规。
 */
const entry = (overrides: Partial<MarketAnalysisTimelineEntry> = {}): MarketAnalysisTimelineEntry => ({
  id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis', status: 'published',
  occurredAt: '2026-12-07T07:34:00.000Z', summaryRef: 'mi-as-1', safeTitle: '', safeExcerpt: '稳定币总量在动。',
  version: 1, runKey: 'run:mi-ar-1', failureCode: null, triggerStatus: null, direction: 'range',
  ...overrides
} as unknown as MarketAnalysisTimelineEntry)

const sections = [
  '稳定币总量在动：总供给 2781.38 亿美元，最近一个完整日净减 7.75 亿美元。',
  '三个窗口都净减：1 日 −7.75 亿、7 日 −26.12 亿、30 日 −129.41 亿。ETF 双币也在流出。',
  '这是存量在撑上涨，不是新资金推动；7 日累计转正则此判断作废。',
  '先不动，等下一轮 7 日累计方向出来再决定。'
]

const chipTemplates = { withConfidence: '{direction}｜置信度：{confidence}', directionOnly: '{direction}' }

let host: HTMLDivElement
let root: Root
beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const render = (value: MarketAnalysisTimelineEntry, triggerOrigin?: Parameters<typeof TimelineRowBody>[0]['triggerOrigin']): HTMLElement => {
  act(() => root.render(<TimelineRowBody
    entry={value}
    directionText="震荡"
    rowExcerpt={value.safeExcerpt ?? undefined}
    excerptFallback={value.safeExcerpt ?? undefined}
    triggerOrigin={triggerOrigin}
    language="zh-CN"
    chipTemplates={chipTemplates}
  />))
  return host
}

describe('时间轴正文：四段', () => {
  it('每段各占一个块，段间可分辨；正文不带标签词', () => {
    const blocks = render(entry({ narrativeSections: sections, narrativeConfidence: '中' })).querySelectorAll('[data-narrative-paragraph]')
    // 四段 + 芯片那一行。
    // 方向牌内联在**首段开头**（用户 2026-12-07：牌子本来就在头上，和正文不是割裂的）：
    // 四段就是四个块，不再有单独那一个「芯片」块。
    expect(blocks).toHaveLength(4)
    // 首段前面多了那颗方向牌，所以正文用「包含」比对（牌与正文同段，不是两段）。
    sections.forEach((section, index) => expect(blocks[index]?.textContent).toContain(section))
    // 方向只出**牌**，且在首段最前面：第一个子元素就是那颗带 data-direction 的牌，
    // 之后紧接着正文（不换行、不单独成段），整段里不许出现「置信度」。
    const first = blocks[0]!
    expect(first.firstElementChild?.getAttribute('data-direction')).toBe('range')
    expect(first.textContent).toContain('震荡')
    expect(first.textContent).not.toContain('置信度')
    expect(document.querySelector('[data-narrative-paragraph="chip"]')).toBeNull()
    // 标签词一个都不许出现在段首。
    for (const block of Array.from(blocks)) {
      for (const label of ['结论：', '论据：', '判断：', '操作建议：']) expect(block.textContent ?? '').not.toContain(label)
    }
  })

  it('读数触发：最前面多一句「刚刚触发」，含规则名与数据日', () => {
    const host1 = render(
      entry({
        narrativeSections: sections,
        triggerStatus: {
          triggerKey: 'signal.etf-flows.etf-flow-anomaly', reasonCode: 'signal-medium-triggered',
          decidedAt: '2026-12-07T07:34:00.000Z',
          signalBasis: { ruleId: 'etf-flow-anomaly', dataDay: '2026-12-04', readings: [{ key: 'netFlowUsd', value: -480_000_000 }] }
        }
      }),
      { rule: { 'etf-flow-anomaly': 'ETF 净流异常' }, value: { netFlowUsd: '净流出' }, ruleUnnamed: '规则未记录', triggerSentence: '刚刚触发：{rule}在 {day} 那天命中{readings}。', triggerSentenceNoReadings: '刚刚触发：{rule}在 {day} 那天命中。' }
    )
    const trigger = host1.querySelector('[data-narrative-paragraph="trigger"]')
    expect(trigger?.textContent).toContain('ETF 净流异常')
    expect(trigger?.textContent).toContain('2026-12-04')
  })

  it('手动触发：没有触发句，第一段就是结论', () => {
    const host1 = render(entry({ narrativeSections: sections }))
    expect(host1.querySelector('[data-narrative-paragraph="trigger"]')).toBeNull()
    expect(host1.querySelector('[data-narrative-paragraph="0"]')?.textContent).toContain(sections[0]!)
  })
})

/**
 * 行上那句「触发：…」与详情**必须同源同字**（用户 2026-12-07：详情里有「刚刚触发：费率符号反转…」，
 * 行上没有）。判据不是「有句子」，而是「就是 composeTriggerNote 在**同一份依据**上算出的那一句」——
 * 两处各拼一份，改一处另一处就会漂。
 */
describe('触发依据：行与详情同源同字', () => {
  const names = {
    rule: { 'funding-sign-flip': '费率符号反转' }, value: { observedAfterFlipPct: '本次费率', floorPct: '上次费率' },
    ruleUnnamed: '规则未记录',
    triggerSentence: '刚刚触发：{rule}在 {day} 那天命中，本次费率 {readings}。',
    triggerSentenceNoReadings: '刚刚触发：{rule}在 {day} 那天命中。'
  }
  const basis = { ruleId: 'funding-sign-flip', dataDay: '2026-12-07', readings: [{ key: 'observedAfterFlipPct', value: -0.009 }, { key: 'floorPct', value: 0.001 }] }

  it('renders exactly the sentence the detail composes from the same basis', () => {
    const host = render(entry({ narrativeSections: sections, triggerBasis: basis } as never), names as never)
    const trigger = host.querySelector('[data-narrative-paragraph="trigger"]')
    expect(trigger).not.toBeNull()
    expect(trigger!.textContent).toBe(composeTriggerNote(basis as never, names as never, 'zh-CN'))
    expect(trigger!.textContent).toContain('费率符号反转')
  })

  it('renders nothing at all when there is no basis (no placeholder)', () => {
    const host = render(entry({ narrativeSections: sections }))
    expect(host.querySelector('[data-narrative-paragraph="trigger"]')).toBeNull()
  })
})

describe('触发句说「发生了什么事」，不说规则名（用户 2026-12-09）', () => {
  const names = {
    ruleUnnamed: '规则未记录', ruleMissing: '这次没拿到触发规则的名字',
    triggerSentence: '刚刚触发：{rule}在 {day} 那天命中{readings}。',
    triggerSentenceNoReadings: '刚刚触发：{rule}在 {day} 那天命中。',
    rule: {}, value: {},
    triggerWhat: {
      whyNow: '所以现在给你这份分析。',
      rangeBreakHigh: '刚刚 {leg} 冲过了最近三天的最高点：从 {from} 涨到 {to}，涨了 {pct}%。',
      rangeBreakLow: '刚刚 {leg} 跌破了最近三天的最低点：从 {from} 跌到 {to}，跌了 {pct}%。',
      sharpMove: '刚刚 {leg} 15 分钟动了 {pct}%，比平常快得多。',
      flip: '几条线的走势从一种组合换成了另一种。',
      flipFromTo: '刚刚几条线的走势从「{from}」变成了「{to}」。',
      flipNow: '现在几条线的走势是「{to}」。',
      flipUnknown: '刚刚几条线换了个样，但哪种组合都对不上。',
      flipGap: '这次没拿到前后是哪两种组合。',
      noMatch: '几条线的走势凑不成任何已知组合。',
      schedule: '到点了，{slot}开盘。',
      legBtc: 'BTC', legEth: 'ETH', legNasdaq: '纳指', legDxy: '美元', legGold: '黄金',
      slotAsia: '亚洲盘', slotEurope: '欧洲盘', slotUs: '美洲盘'
    },
    legNames: { btc: 'BTC', eth: 'ETH', nasdaq: '纳指', dxy: '美元', gold: '黄金' },
    scenarioNames: ['钱在躲', '钱变贵', '钱在冒险（还留着保险）', '不怕了', '只有加密在动']
  } as never

  it('turns a real range break into what happened, not into a rule name', () => {
    // 2026-12-09 真机那条：`range-break-btc`，close 50542.7、rangeHigh 48750。
    const basis = {
      ruleId: 'range-break-btc', dataDay: '2026-12-09',
      readings: [{ key: 'close', value: 50542.7 }, { key: 'rangeHigh', value: 48750 }]
    }
    const sentence = composeTriggerNote(basis as never, names, 'zh-CN') ?? ''
    expect(sentence).toContain('BTC')
    expect(sentence).toContain('冲过了最近三天的最高点')
    expect(sentence).toContain('48,750')
    expect(sentence).toContain('50,542')
    // 「涨了多少」也要给：读者靠它判断这事有多严重（(50542.7−48750)/48750 ≈ 3.7%）。
    expect(sentence).toContain('涨了 3.7%')
    // 读者不需要我们的分类名、也不需要账本键名。
    for (const jargon of ['区间', '上沿', '规则', '阈值', 'close', 'rangeHigh']) {
      expect(sentence).not.toContain(jargon)
    }
    expect(sentence.trimEnd().endsWith('所以现在给你这份分析。')).toBe(true)
  })

  it('says a sharp move in plain words too', () => {
    const sentence = composeTriggerNote({
      ruleId: 'sharp-move-btc', dataDay: '2026-12-09', readings: [{ key: 'returnPercent', value: -0.92 }]
    } as never, names, 'zh-CN') ?? ''
    expect(sentence).toContain('15 分钟动了 0.92%')
    expect(sentence).not.toContain('急动')
    expect(sentence.trimEnd().endsWith('所以现在给你这份分析。')).toBe(true)
  })
})

describe('判读变化说清「从哪一种变成哪一种」（2026-12-09）', () => {
  const names = {
    ruleUnnamed: '规则未记录', ruleMissing: '这次没拿到触发规则的名字',
    triggerSentence: '{rule}', triggerSentenceNoReadings: '{rule}',
    rule: {}, value: {},
    triggerWhat: {
      whyNow: '所以现在给你这份分析。',
      rangeBreakHigh: 'x', rangeBreakLow: 'x', sharpMove: 'x', schedule: 'x',
      flip: '几条线的走势从一种组合换成了另一种。',
      flipFromTo: '刚刚几条线的走势从「{from}」变成了「{to}」。',
      flipNow: '现在几条线的走势是「{to}」。',
      flipUnknown: '刚刚几条线换了个样，但哪种组合都对不上。',
      flipGap: '这次没拿到前后是哪两种组合。',
      noMatch: 'x',
      legBtc: 'BTC', legEth: 'ETH', legNasdaq: '纳指', legDxy: '美元', legGold: '黄金',
      slotAsia: '亚洲盘', slotEurope: '欧洲盘', slotUs: '美洲盘'
    },
    legNames: { btc: 'BTC', eth: 'ETH', nasdaq: '纳指', dxy: '美元', gold: '黄金' },
    scenarioNames: ['钱在躲', '钱变贵', '钱在冒险（还留着保险）', '不怕了', '只有加密在动']
  } as never

  it('names both combinations when the reading flipped from one to another', () => {
    const sentence = composeTriggerNote({
      ruleId: 'reading-flip', dataDay: '2026-12-09',
      readings: [{ key: 'readingChange', value: 0 }, { key: 'previousLanded', value: 1 }, { key: 'previousScenarioIndex', value: 0 }, { key: 'scenarioIndex', value: 2 }]
    } as never, names, 'zh-CN') ?? ''
    expect(sentence).toContain('从「钱在躲」变成了「钱在冒险（还留着保险）」')
    expect(sentence.trimEnd().endsWith('所以现在给你这份分析。')).toBe(true)
  })

  it('says plainly when it matches no known combination', () => {
    const sentence = composeTriggerNote({
      ruleId: 'reading-no-match', dataDay: '2026-12-09',
      readings: [{ key: 'readingChange', value: 1 }, { key: 'previousLanded', value: 1 }, { key: 'previousScenarioIndex', value: 4 }, { key: 'scenarioIndex', value: -1 }]
    } as never, names, 'zh-CN') ?? ''
    expect(sentence).toContain('哪种组合都对不上')
  })

  it('never invents a “from” when nothing landed before', () => {
    // `previousLanded=0`：之前从没落地过，没有「从」可讲——直接说现在是什么。
    const sentence = composeTriggerNote({
      ruleId: 'reading-flip', dataDay: '2026-12-09',
      readings: [{ key: 'readingChange', value: 0 }, { key: 'previousLanded', value: 0 }, { key: 'previousScenarioIndex', value: -1 }, { key: 'scenarioIndex', value: 3 }]
    } as never, names, 'zh-CN') ?? ''
    expect(sentence).toContain('现在几条线的走势是「不怕了」')
    expect(sentence).not.toContain('从「')
  })
})

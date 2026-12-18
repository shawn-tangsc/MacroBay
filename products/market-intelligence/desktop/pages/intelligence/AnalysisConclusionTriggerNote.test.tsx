// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import type { MarketAnalysisTimelineDetail } from '../../shared/ipc/marketAnalysisTimelineClient'
import { AnalysisConclusionDetail } from './AnalysisConclusionDetail'
import { derivativesText } from '@capabilities/derivatives/ui'

/**
 * 读数触发的正文开头那句「刚刚发生了什么」（用户 2026-12-07 定）。
 *
 * 判据三条：
 * 1. **读数触发**：正文最开头单独一段，含规则名与数据日（与「最近一次判定」那行同一份账本）。
 * 2. **手动触发**：正文第一段必须是结论——出现「刚刚触发」或「手动发起」都算红。
 * 3. 把触发句删掉（不渲染）必须红。
 */
const zh = productText['zh-CN'].pages.intelligence.portal
const text = { ...zh.analysisTimeline, failureReasons: derivativesText['zh-CN'].failureReasons, triggerStatus: { ...zh.analysisTimeline.triggerStatus, reasons: derivativesText['zh-CN'].triggerStatus.reasons }, ...zh.analysisWorkspace, readableLocale: 'zh-CN' as const }
const asOf = '2026-12-07T06:25:00.000Z'

const detail = (summary: Record<string, unknown>, triggerKey: string): MarketAnalysisTimelineDetail => ({
  run: { id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', asOf, dataCutoff: asOf, evidenceCount: 1, change: null, triggerKey },
  summary: {
    id: 'mi-as-1', version: 1, evidenceCount: 1, dataCaveats: [], createdAt: asOf,
    knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [], nextCatalysts: [],
    conclusion: {
      direction: 'range', summary: '稳定币总量几乎没动。', change: '', causalChain: '连续四天净流出。',
      conditions: [], macro: null, evidenceStrength: null, dataGaps: []
    },
    ...summary
  },
  predictions: []
} as unknown as MarketAnalysisTimelineDetail)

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

const render = (value: MarketAnalysisTimelineDetail): string => {
  act(() => root.render(<AnalysisConclusionDetail detail={value} text={text} />))
  return host.textContent ?? ''
}

const quietNarrative = (trigger?: Readonly<{ ruleId: string; dataDay?: string; readings: readonly Readonly<{ key: string; value: number }>[]; revision?: Readonly<{ key: string; previous: number; current: number }>; retry?: boolean }>) => ({
  previous: '稳定币总量今天几乎没动，但已连续四天净流出。',
  judgement: '1 日净减 8.4 亿美元；连续四个交易日同向。',
  expectation: '只要 7 日还在流出，上行的弹药就在变少；7 日转正这条判断作废。',
  plan: '先不动，等下一轮读数确认。',
  kind: 'capital',
  quiet: true,
  ...(trigger === undefined ? {} : { trigger })
})

describe('读数触发的正文首句', () => {
  it('读数触发：最开头一句写清规则名与数据日', () => {
    const body = render(detail({
      sessionNarrative: quietNarrative({ ruleId: 'etf-flow-anomaly', dataDay: '2026-12-04', readings: [{ key: 'netFlowUsd', value: -480_000_000 }] })
    }, 'signal.etf-flows.etf-flow-anomaly'))
    expect(body).toContain('刚刚触发：ETF 净流异常在 2026-12-04 那天命中')
    expect(body).toContain('净流出 -480,000,000')
    // 触发句在四段之前：结论段仍完整。
    expect(body.indexOf('刚刚触发')).toBeLessThan(body.indexOf('稳定币总量今天几乎没动'))
  })

  it('数据修订：那句写明「数据修订」与前后两个值', () => {
    const body = render(detail({
      sessionNarrative: quietNarrative({
        ruleId: 'etf-flow-anomaly', dataDay: '2026-12-04',
        readings: [{ key: 'netFlowUsd', value: -1_060_000_000 }],
        revision: { key: 'netFlowUsd', previous: -480_000_000, current: -1_060_000_000 }
      })
    }, 'signal.etf-flows.etf-flow-anomaly'))
    expect(body).toContain('数据修订')
    expect(body).toContain('净流出从 -480,000,000 修到 -1,060,000,000')
  })

  it('补跑：那句写明「上次没跑成、这次补跑」，不让读者以为又来了新数据', () => {
    const body = render(detail({
      sessionNarrative: quietNarrative({ ruleId: 'stablecoin-daily-arrival', dataDay: '2026-12-07', readings: [], retry: true })
    }, 'signal.capital.stablecoin-daily-arrival'))
    expect(body).toContain('上次没跑成')
    expect(body).toContain('补跑')
  })

  it('手动触发：正文第一段是结论，不出现「刚刚触发」也不出现「手动发起」', () => {
    const body = render(detail({ sessionNarrative: quietNarrative() }, 'manual.refresh'))
    expect(body).toContain('稳定币总量今天几乎没动')
    expect(body).not.toContain('刚刚触发')
    expect(body).not.toContain('手动发起')
  })

  it('四段都印出来，且不带标签词（像正常人说话，靠顺序与空行分结构）', () => {
    const body = render(detail({ sessionNarrative: quietNarrative() }, 'manual.refresh'))
    // 四段各自的文字都在。
    expect(body).toContain('稳定币总量今天几乎没动，但已连续四天净流出。')
    expect(body).toContain('1 日净减 8.4 亿美元；连续四个交易日同向。')
    expect(body).toContain('只要 7 日还在流出，上行的弹药就在变少；7 日转正这条判断作废。')
    expect(body).toContain('先不动，等下一轮读数确认。')
    // 不许出现「结论：」「论据：」「判断：」「操作建议：」这种标签前缀。
    for (const label of ['结论', '论据', '判断', '操作建议']) expect(body).not.toContain(`${label}：`)
    // 段与段之间有空行（不是连排一坨）。
    expect(body).toContain('\n\n')
  })
})
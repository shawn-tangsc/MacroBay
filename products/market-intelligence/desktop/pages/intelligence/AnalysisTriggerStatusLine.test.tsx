// @vitest-environment happy-dom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { AnalysisTriggerStatusLine, type AnalysisTriggerStatusText } from './AnalysisTriggerStatusLine'
import { composeTriggerNote } from './AnalysisConclusionSessionNarrative'

/**
 * 时间轴那一行「最近一次判定」要说清**刚刚发生了什么**（用户 2026-12-07 原话：
 * 「触发也要说明，刚刚发生了什么事儿」）。
 *
 * 真机上那一行只有「规则触发，已开始分析」——读者看不出是哪条规则、什么数据触发的。
 * 判据三条：
 * 1. 有账本证据时，那一行同时出现**规则名**与**数据日**（以及关键读数）；
 * 2. 证据里没有读数时，只写规则名 + 数据日，**不许出现任何读数**；
 * 3. 改回「规则触发」那句必须红——所以下面断的是「那一行等于依据句」，不是「包含某词」。
 */
const text: AnalysisTriggerStatusText = {
  label: '最近一次判定',
  since: '起',
  slotOnTime: '准时开跑',
  slotLateBy: '这次晚 {minutes} 分 {seconds} 秒开跑',
  slotLateByMinutes: '这次晚 {minutes} 分开跑',
  reasons: { 'signal-medium-triggered': '规则触发，已开始分析' },
  signalBasisRule: '{rule}（{day}）',
  signalBasisRuleNoDay: '{rule}',
  signalBasisSeparator: ' · '
}

const names = {
  ruleNames: { 'etf-flow-anomaly': 'ETF 净流异常' },
  valueNames: { netFlowUsd: '净流出' },
  ruleUnnamed: '规则未记录'
}

const mounted: Root[] = []
afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount())
})

const lineText = (status: Parameters<typeof AnalysisTriggerStatusLine>[0]['status'], withNames = true): string => {
  const container = document.createElement('div')
  const root = createRoot(container)
  mounted.push(root)
  act(() => {
    root.render(createElement(AnalysisTriggerStatusLine, {
      status,
      text,
      oneOff: false,
      formatDecidedAt: (instant: string) => instant,
      ...(withNames ? names : {})
    }))
  })
  return container.textContent ?? ''
}

describe('最近一次判定：规则名 + 数据日', () => {
  it('账本有读数时，那一行写出规则名、数据日与读数', () => {
    const line = lineText({
      triggerKey: 'signal.etf-flows.etf-flow-anomaly',
      reasonCode: 'signal-medium-triggered',
      decidedAt: '2026-12-07T06:25:00.000Z',
      signalBasis: { ruleId: 'etf-flow-anomaly', dataDay: '2026-12-04', readings: [{ key: 'netFlowUsd', value: -480_000_000 }] }
    })
    expect(line).toContain('ETF 净流异常（2026-12-04）')
    expect(line).toContain('净流出 -480,000,000')
    // 改回「规则触发」四个字，这条立刻红：读者又看不出是哪条规则、哪天。
    expect(line).not.toContain('规则触发，已开始分析')
  })

  it('证据里没有读数：只写规则名 + 数据日，一个读数都不出现', () => {
    const line = lineText({
      triggerKey: 'signal.etf-flows.etf-flow-anomaly',
      reasonCode: 'signal-medium-triggered',
      decidedAt: '2026-12-07T06:25:00.000Z',
      signalBasis: { ruleId: 'etf-flow-anomaly', dataDay: '2026-12-04', readings: [] }
    })
    expect(line).toContain('ETF 净流异常（2026-12-04）')
    expect(line).not.toContain('净流出')
  })

  it('老记录没有依据（或没有名字表）：照旧念原因句，不报错也不编', () => {
    expect(lineText({
      triggerKey: 'calendar.refresh',
      reasonCode: 'signal-medium-triggered',
      decidedAt: '2026-12-07T06:25:00.000Z'
    })).toContain('规则触发，已开始分析')
    // 有依据但没有名字表：退回原因句，不把内部 id 端上屏。
    const noNames = lineText({
      triggerKey: 'signal.etf-flows.etf-flow-anomaly',
      reasonCode: 'signal-medium-triggered',
      decidedAt: '2026-12-07T06:25:00.000Z',
      signalBasis: { ruleId: 'etf-flow-anomaly', dataDay: '2026-12-04', readings: [] }
    }, false)
    expect(noNames).not.toContain('etf-flow-anomaly')
  })
})

describe('时间轴那一行与详情用同一句话（2026-12-10 漏改的防线）', () => {
  const plainNames = {
    ruleUnnamed: '规则未记录', ruleMissing: '这次没拿到触发规则的名字',
    triggerSentence: '刚刚触发：{rule}在 {day} 那天命中{readings}。',
    triggerSentenceNoReadings: '刚刚触发：{rule}在 {day} 那天命中。',
    rule: {}, value: { close: '收', rangeHigh: '区间上沿' },
    triggerWhat: {
      whyNow: '所以现在给你这份分析。',
      rangeBreakHigh: '刚刚 {leg} 冲过了最近三天的最高点：从 {from} 涨到 {to}，涨了 {pct}%。',
      rangeBreakLow: '刚刚 {leg} 跌破了最近三天的最低点：从 {from} 跌到 {to}，跌了 {pct}%。',
      sharpMove: '刚刚 {leg} 15 分钟动了 {pct}%，比平常快得多。',
      flip: 'x', flipFromTo: '{from}{to}', flipNow: '{to}', flipUnknown: 'x', flipGap: 'x', noMatch: 'x',
      schedule: '到点了，{slot}开盘。',
      legBtc: 'BTC', legEth: 'ETH', legNasdaq: '纳指', legDxy: '美元', legGold: '黄金',
      slotAsia: '亚洲盘', slotEurope: '欧洲盘', slotUs: '美洲盘'
    },
    legNames: { btc: 'BTC', eth: 'ETH', nasdaq: '纳指', dxy: '美元', gold: '黄金' },
    scenarioNames: []
  } as never

  it('renders exactly the sentence the detail composes from the same evidence', () => {
    // 2026-12-10 真机：时间轴那条还是「刚刚触发：规则未记录…close 50,773.5…」，因为那一面
    // 自己拼了一句。现在两面都调 `composeTriggerNote`，这句必须逐字相同。
    const basis = {
      ruleId: 'range-break-btc', dataDay: '2026-12-09',
      readings: [{ key: 'close', value: 50_773.5 }, { key: 'rangeHigh', value: 48_750 }]
    }
    const expected = composeTriggerNote(basis as never, plainNames, 'zh-CN') ?? ''
    const container = document.createElement('div')
    const root = createRoot(container)
    mounted.push(root)
    act(() => {
      root.render(createElement(AnalysisTriggerStatusLine, {
        status: { triggerKey: 'signal.market-state.range-break-btc', reasonCode: 'signal-medium-triggered', decidedAt: '2026-12-10T02:00:00.000Z', signalBasis: basis },
        text,
        oneOff: false,
        formatDecidedAt: (instant: string) => instant,
        ...names,
        plain: { names: plainNames, locale: 'zh-CN', ruleTable: {} }
      }))
    })
    const line = container.textContent ?? ''
    // 两个渲染面逐字一致——这是这次漏改的根因防线。
    expect(line).toContain(expected)
    for (const jargon of ['规则未记录', 'close', 'rangeHigh']) expect(line).not.toContain(jargon)
  })
})

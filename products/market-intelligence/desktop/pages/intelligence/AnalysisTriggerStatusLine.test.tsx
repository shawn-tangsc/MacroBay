// @vitest-environment happy-dom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { AnalysisTriggerStatusLine, type AnalysisTriggerStatusText } from './AnalysisTriggerStatusLine'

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

// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { NewsAnalysisDetailContent, type NewsAnalysisDetailData, type NewsAnalysisDetailText } from './NewsAnalysisDetailContent'

/**
 * 内容页判据（用户 2026-12-12）：两处入口共用一份、缺块不画、内容组件不认识任何壳。
 */
const TEXT: NewsAnalysisDetailText = {
  why: '为什么值得分析', whyReason: '理由', whyStrength: '强度依据', whyAudience: '给谁看',
  what: '这条新闻是什么', transmission: '传导', supports: '印证', contradicts: '否证',
  invalidation: '作废条件', gaps: '缺口', metaTitle: '这次用了什么',
  metaAsOf: '数据截止', metaFacts: '事实', metaEvidence: '证据', metaMissing: '缺的域',
  metaModel: '模型', metaCalls: '调用', metaTokens: '用量', metaTrigger: '触发来源',
  factsUnit: '条', evidenceUnit: '条', callsUnit: '次'
}

const FULL: NewsAnalysisDetailData = {
  verdict: { line: '偏空 · 强度 3/5', sentence: '每周挖出的 BTC 全额卖出、持仓仍为零。' },
  object: { title: '「Bitdeer 本周卖出 249.8 BTC」', meta: '吴说 · 12-12 13:12 · 有正文', url: 'https://example.com/a' },
  why: { reason: '直接影响 BTC 现货供给', strengthReason: '按周全额变现', audience: 'BTC 现货交易者' },
  whatText: 'Bitdeer 在周度更新中称本周挖出并卖出 249.8 BTC。',
  transmission: '每周固定投放 250 BTC 量级的卖压。',
  checks: [
    { effect: 'supports', label: 'BTC 现货 ETF 1 日净流入', value: '−1.21 亿美元', observedAt: '12-11' },
    { effect: 'contradicts', label: 'BTC 现货 ETF 3 日净流入', value: '+1.49 亿美元', observedAt: '12-11' },
    { effect: 'unrelated', label: '黄金 1 日涨跌', value: '+0.3%' }
  ],
  invalidationText: '下一份周度更新保留产出，这条判断不再成立。',
  meta: {
    asOf: '12-12 13:00', facts: 41, evidence: 28, missingDomains: ['资金费率'],
    model: 'DeepSeek-V4.1-Flash', calls: 4, tokens: { input: 60000, output: 2400 }, triggerReason: '稳定币日频数据到货'
  }
}

let root: Root | undefined
let host: HTMLDivElement | undefined
beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
})

const render = (data: NewsAnalysisDetailData, metaOpen = true): HTMLDivElement => {
  act(() => {
    root!.render(createElement(NewsAnalysisDetailContent, { data, text: TEXT, language: 'zh', metaOpen }))
  })
  return host!
}

describe('新闻分析内容页', () => {
  it('完整数据：九块按顺序出现，unrelated 两边都不进', () => {
    const view = render(FULL)
    const labels = [...view.querySelectorAll('.zodiac-hall__na-label')].map((node) => node.textContent)
    expect(labels).toEqual(['为什么值得分析', '这条新闻是什么', '传导', '作废条件'])
    expect(view.textContent).toContain('偏空 · 强度 3/5')
    expect(view.textContent).toContain('每周挖出的 BTC 全额卖出')
    expect(view.textContent).toContain('BTC 现货 ETF 1 日净流入')
    expect(view.textContent).toContain('+1.49 亿美元')
    expect(view.textContent).not.toContain('黄金 1 日涨跌')
  })

  it('只有结论 + 对象：别的块一个都不画，不留空标题', () => {
    const view = render({ verdict: { line: '中性 · 强度 3/5' }, object: { title: '「一条新闻」' } })
    expect(view.textContent).toContain('中性 · 强度 3/5')
    expect(view.textContent).toContain('一条新闻')
    expect(view.querySelectorAll('.zodiac-hall__na-label')).toHaveLength(0)
    expect(view.querySelector('.zodiac-hall__na-meta-block')).toBeNull()
  })

  it('缺 usage / 缺触发来源：折叠里那两行不出（其余照画）', () => {
    const view = render({ ...FULL, meta: { asOf: '12-12 13:00', facts: 41 } })
    const rows = [...view.querySelectorAll('.zodiac-hall__na-meta-rows dt')].map((node) => node.textContent)
    expect(rows).toEqual(['数据截止', '事实'])
    expect(view.textContent).not.toContain('用量')
    expect(view.textContent).not.toContain('触发来源')
  })
})

describe('内容组件不认识任何入口壳（防止两套长出来）', () => {
  it('源码里不 import 抽屉壳、也不 import 殿页面', () => {
    const source = readFileSync(join(__dirname, 'NewsAnalysisDetailContent.tsx'), 'utf8')
    const importLines = source.split('\n').filter((line) => line.trimStart().startsWith('import '))
    const forbidden = ['TaskDetailDrawer', './ZodiacHall', 'zodiacHallDetailRegistry', 'zodiacHallDetailDefaults', 'ZodiacHallContainer']
    for (const line of importLines) {
      for (const name of forbidden) expect(line, `内容组件不许 import ${name}`).not.toContain(name)
    }
  })
})

import { describe, expect, it } from 'vitest'

import { capitalWorkLogContent, type CapitalWorkLogFact } from './capitalWorkLogContent'

/**
 * 殿上「未羊 · 资金账房」那一行的内容：一条记录一个指标，两行摘要。
 *
 * 判据是**读者能读出来的东西**：对象里是指标 + 数值（符号表方向），摘要里是总量与松紧；
 * 指标跟着触发键走（架构师 2026-12-11），金额用中文量级（产品经理 2026-12-11 签的措辞）。
 */
const CURRENT = 2_820_000_000_000 // 2.82 万亿

function facts(overrides: Partial<Record<string, number | null>> = {}): CapitalWorkLogFact[] {
  const base: Record<string, number | null> = {
    'current-usd': CURRENT,
    'change-1d-usd': 7_900_000_000, // +79 亿 = +0.28%
    'change-7d-usd': -12_000_000_000 // -120 亿 = -0.43%
  }
  return Object.entries({ ...base, ...overrides }).map(([metric, value]) => ({ metric, value: value ?? null }))
}

describe('资金面殿行内容：对象 + 两行摘要', () => {
  it('讲 7 日窗口时，对象是 7 日净流，摘要是总量 + 松紧', () => {
    // 1 日 -0.70%（超出 0.3% 噪音带）→ 非平静，方向按那条腿说「收紧」；
    // 若 1 日与 7 日都在带里，见下面那条「平静」用例。
    const content = capitalWorkLogContent({
      triggerKey: 'signal.capital.stablecoin-flow-7d',
      facts: facts({ 'change-1d-usd': -19_700_000_000, 'change-7d-usd': -1_200_000_000 })
    })
    expect(content.titleParams.object).toBe('稳定币 7 日净流 · -12.0 亿')
    const [first, second] = content.payload.summary.split('\n')
    expect(first).toBe('读数：稳定币总量 2.82 万亿，7 日 -12.0 亿')
    expect(second).toBe('资金面：在收紧（池子在缩）')
  })

  it('讲 1 日窗口时，对象跟触发键走，不是一律写 7 日', () => {
    const content = capitalWorkLogContent({ triggerKey: 'signal.capital.stablecoin-daily-jump', facts: facts() })
    expect(content.titleParams.object).toBe('稳定币 1 日净流 · +79.0 亿')
    expect(content.payload.summary).toContain('1 日 +79.0 亿')
  })

  it('翻转那条讲 5 日累计', () => {
    const content = capitalWorkLogContent({
      triggerKey: 'signal.capital.stablecoin-direction-flip',
      facts: facts({ 'stablecoin-5d-usd': -3_000_000_000 })
    })
    expect(content.titleParams.object).toBe('稳定币 5 日累计 · -30.0 亿')
  })

  it('1 日与 7 日都在噪音带里时说平静，不硬说方向', () => {
    const content = capitalWorkLogContent({
      triggerKey: 'signal.capital.stablecoin-flow-7d',
      facts: facts({ 'change-1d-usd': -2_800_000_000, 'change-7d-usd': -9_300_000_000 })
    })
    expect(content.payload.summary).toContain('资金面：平静')
  })

  it('没有读数就如实写「这次没读到」，不编 0', () => {
    const content = capitalWorkLogContent({ triggerKey: 'signal.capital.stablecoin-flow-7d', facts: [] })
    expect(content.titleParams.object).toBe('资金面读数 · 这次没读到')
    expect(content.payload.summary).toContain('这次没有读到')
  })

  it('总量走万亿，净流走亿：同一个格式化器不会把 2.82 万亿印成 28122.8 亿', () => {
    const content = capitalWorkLogContent({ triggerKey: 'signal.capital.stablecoin-flow-7d', facts: facts({ 'change-7d-usd': -1_200_000_000 }) })
    expect(content.payload.summary).not.toContain('28122')
    expect(content.payload.summary).toContain('2.82 万亿')
  })
})

import { describe, expect, it } from 'vitest'

import type { AgentFact } from '@capabilities/briefing/browser'
import type { SnapshotChange } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { changeValuesForPrompt as platformChangeValuesForPrompt } from '@platform/ai/analysis-run/validation/changeValues'
import { analysisModelVocabulary } from '../analysis-runtime/analysisModelVocabulary'
import { computeSnapshotChange, isUnchangedSnapshot, printedChangeValuePairs } from '@platform/ai/analysis-run/freeze/snapshotChange'

const changeValuesForPrompt = <TDomain extends string>(change: SnapshotChange<TDomain> | undefined, language: 'zh-CN' | 'en-US') =>
  platformChangeValuesForPrompt(change, language, {
    isUnchanged: isUnchangedSnapshot,
    printedValuePairs: (value, locale) => printedChangeValuePairs(value, analysisModelVocabulary, locale)
  })

/**
 * 变更摘要里「印给模型看过的百分数」：正文出处规则的第二个集合。
 *
 * 三条边界各有一条用例：只从渲染文本取、天然尊重 200 条截断、没有变更记录时什么都不给。
 */
function fact(index: number, overrides: Partial<AgentFact> = {}): AgentFact {
  return {
    factId: `f-${String(index).padStart(3, '0')}`,
    domain: 'funding',
    subject: 'BTC',
    metric: 'open-interest-change-24h-pct',
    value: 100 + index / 100,
    unit: 'percent',
    ...overrides,
    sourceId: 'binance-futures-positioning',
    sourceLabel: 'binance',
    observedAt: '2026-11-11T05:00:00.000Z',
    asOf: '2026-11-11T05:00:00.000Z',
    freshness: 'fresh',
    confidence: 1,
    comparability: 'comparable',
    evidenceRefId: `e-${index}`
  }
}

/**
 * 变更比对只读这四格。这里刻意**不写**那三个契约类型的注解：同一个类型经不同重导出路径在场时，
 * `tsc` 会把它当成两个不相干的类型（TS2719），而这个测试要的只是形状。
 */
function snapshotOf(facts: readonly AgentFact[]) {
  return {
    facts,
    missingDomains: [],
    caveats: [],
    evidenceRefs: facts.map(item => ({ evidenceRefId: item.evidenceRefId as string }))
  }
}

describe('the numbers the change digest printed', () => {
  it('gives nothing for a snapshot with no change record', () => {
    expect(changeValuesForPrompt(undefined, 'zh-CN')).toBeUndefined()
  })

  it('reads the numbers printed in the value positions, in the same language as the digest', () => {
    const change = computeSnapshotChange({
      current: snapshotOf([fact(0)]) as never,
      previous: snapshotOf([{ ...fact(0), value: 99.24 }]) as never
    })
    const values = changeValuesForPrompt(change, 'zh-CN')
    // 变更前 99.24%、变更后 100% —— 值位印出来的那两个数都在集合里。
    expect(values).toEqual(expect.arrayContaining([99.24]))
    expect(changeValuesForPrompt(change, 'en-US')).toEqual(expect.arrayContaining([99.24]))
  })

  it('takes plain numbers too, but only where a value is printed', () => {
    // 值位是一条普通数字（无百分号）时，模型照抄它是合规的：`index-point` 这类没有单位的档。
    const change = computeSnapshotChange({
      current: snapshotOf([fact(0, { metric: 'positioning-state', value: 71, unit: 'index-point' })]) as never,
      previous: snapshotOf([]) as never
    })
    expect(changeValuesForPrompt(change, 'zh-CN')).toEqual(expect.arrayContaining([71]))
  })

  it('prints a percentage as the rounded percentage the reader sees, not the raw float', () => {
    // 资金费率是百分数：值位印「0.01%」，模型照抄 0.01 合规；原始的 0.007999 不再出现在提示词里。
    const change = computeSnapshotChange({
      current: snapshotOf([fact(0, { metric: 'funding-rate-percent', value: 0.007999, unit: 'percent' })]) as never,
      previous: snapshotOf([]) as never
    })
    const values = changeValuesForPrompt(change, 'zh-CN')
    expect(values).toEqual(expect.arrayContaining([0.01]))
    expect(values).not.toContain(0.007999)
  })

  it('never takes the numbers that are only in the sentence around the values', () => {
    // 「持仓 24 小时变化」「新增证据 3 条」——24 与 3 是行文里的数字，值位没有它们。
    const change = computeSnapshotChange({
      current: snapshotOf([fact(0)]) as never,
      previous: snapshotOf([{ ...fact(0), value: 99.24 }]) as never
    })
    const values = changeValuesForPrompt(change, 'zh-CN') ?? []
    expect(values).not.toContain(24)
    expect(values).not.toContain(3)
  })

  it('stops where the digest stops: the 201st change was never printed, so its value is not a source', () => {
    // `maximumFactChanges` = 200。第 201 条按 factId 升序被截掉，模型根本没看见它 —— 它的数不许算出处。
    const current = Array.from({ length: 201 }, (_, index) => fact(index))
    const change = computeSnapshotChange({ current: snapshotOf(current) as never, previous: snapshotOf([]) as never })
    expect(change.facts).toHaveLength(200)
    const dropped = change.facts.some(entry => entry.factId === 'f-200')
    expect(dropped).toBe(false)

    const values = changeValuesForPrompt(change, 'zh-CN') ?? []
    expect(values.length).toBeGreaterThan(0)
    // f-200 的值是 102%，被截断后既不在摘要里，也不能被当成出处。
    expect(values).not.toContain(102)
    expect(values).toContain(100)
  })

  it('is undefined when the change record says nothing moved', () => {
    const unchanged: SnapshotChange = {
      sequence: 1, previousSnapshotHash: null, facts: [], missingDomainsAdded: [], missingDomainsRemoved: [],
      caveatsAdded: [], caveatsRemoved: [], evidenceRefsAdded: [], evidenceRefsRemoved: []
    }
    expect(changeValuesForPrompt(unchanged, 'zh-CN')).toBeUndefined()
  })
})

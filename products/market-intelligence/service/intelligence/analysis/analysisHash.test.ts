import { describe, expect, it } from 'vitest'

import {
  buildAnalysisSnapshotHash,
  snapshotHashInput,
  buildAnalysisIdempotencyKey,
  canonicalizeMarketAnalysisJson,
  hashMarketAnalysisJson
} from './analysisHash'

describe('analysisHash', () => {
  it('canonicalizes object keys before hashing', () => {
    const left = { eventGroupId: 'mi-eg-1', snapshotHash: 'abc', analysisPhase: 'initial', triggerKey: 'first' }
    const right = { triggerKey: 'first', analysisPhase: 'initial', snapshotHash: 'abc', eventGroupId: 'mi-eg-1' }

    expect(canonicalizeMarketAnalysisJson(left)).toBe(canonicalizeMarketAnalysisJson(right))
    expect(hashMarketAnalysisJson(left)).toBe(hashMarketAnalysisJson(right))
  })

  /**
   * `-0` 不是「非规范值」：JSON 里它和 `0` 是同一个值（`JSON.stringify(-0) === '0'`），
   * 落库后再读出来也正是 `0`。2026-12-07 10:0x 真机：读数经四舍五入得到 `-0`，
   * 整条分析在**冻结**这一步死掉（作业 `lastError` = `analysis-invalid-output-schema`，
   * 快照没写、库里没有运行行），下拉里四档点下去全部失败。
   */
  it('canonicalizes -0 to 0 instead of rejecting a formatting edge', () => {
    expect(canonicalizeMarketAnalysisJson({ value: -0 })).toBe(canonicalizeMarketAnalysisJson({ value: 0 }))
    expect(hashMarketAnalysisJson({ value: -0 })).toBe(hashMarketAnalysisJson({ value: 0 }))
  })

  it('rejects the values JSON cannot represent, and names the path', () => {
    expect(() => canonicalizeMarketAnalysisJson({ value: Number.NaN })).toThrow('analysis-invalid-output-schema')
    expect(() => canonicalizeMarketAnalysisJson({ value: Number.POSITIVE_INFINITY })).toThrow('analysis-invalid-output-schema')
    // 只说一个码，事后要翻多久日志才找得到是哪条读数——路径与值必须一起带出来。
    expect(() => canonicalizeMarketAnalysisJson({ facts: [{ unit: Number.NaN }] }))
      .toThrow(/analysis-invalid-output-schema:facts\[0\]\.unit=NaN/u)
  })

  /** 显式写成 `undefined` 的字段与「没这个字段」在 JSON 里是同一件事：哈希只认落库后能读到的形状。 */
  it('drops fields written as undefined, exactly like persistence does', () => {
    expect(canonicalizeMarketAnalysisJson({ unit: undefined, value: 1 }))
      .toBe(canonicalizeMarketAnalysisJson({ value: 1 }))
  })

  it('builds the same idempotency key for semantically identical inputs', () => {
    expect(buildAnalysisIdempotencyKey({
      eventGroupId: 'mi-eg-1', snapshotHash: 'snapshot', analysisPhase: 'initial', triggerKey: 'macro-release'
    })).toBe(buildAnalysisIdempotencyKey({
      triggerKey: 'macro-release', analysisPhase: 'initial', snapshotHash: 'snapshot', eventGroupId: 'mi-eg-1'
    }))
  })

  it('hashes an evidence snapshot from its canonical visible contents', () => {
    const common = { profileId: 'crypto-market-analysis-v1', asOf: '2026-09-25T08:30:00.000Z', dataCutoff: '2026-09-25T08:30:00.000Z', missingDomains: ['funding'], caveats: [], evidenceRefs: [{ evidenceRefId: 'ev-2' }, { evidenceRefId: 'ev-1' }] }
    expect(buildAnalysisSnapshotHash({ ...common, facts: [{ factId: 'fact-2' }, { factId: 'fact-1' }] }))
      .toBe(buildAnalysisSnapshotHash({ ...common, facts: [{ factId: 'fact-1' }, { factId: 'fact-2' }] }))
  })

  it('uses domain then fact id when fact identities share an id', () => {
    const common = { profileId: 'crypto-market-analysis-v1', asOf: '2026-09-25T08:30:00.000Z', dataCutoff: '2026-09-25T08:30:00.000Z', missingDomains: [], caveats: [], evidenceRefs: [] }
    expect(buildAnalysisSnapshotHash({ ...common, facts: [{ factId: 'same', domain: 'sentiment' }, { factId: 'same', domain: 'macro' }] }))
      .toBe(buildAnalysisSnapshotHash({ ...common, facts: [{ factId: 'same', domain: 'macro' }, { factId: 'same', domain: 'sentiment' }] }))
  })

  it('covers exactly the visible snapshot fields, so the derived change record cannot alter the hash', () => {
    const common = { profileId: 'crypto-market-analysis-v1', asOf: '2026-09-25T08:30:00.000Z', dataCutoff: '2026-09-25T08:30:00.000Z', facts: [{ factId: 'fact-1' }], missingDomains: [], caveats: [], evidenceRefs: [] }
    const change = { sequence: 2, previousSnapshotHash: 'h1', facts: [{ factId: 'fact-1', domain: 'macro', metric: 'actual', kind: 'changed', previousValue: '3.2', value: '3.4' }], missingDomainsAdded: [], missingDomainsRemoved: [], caveatsAdded: [], caveatsRemoved: [], evidenceRefsAdded: [], evidenceRefsRemoved: [] }
    // 真实快照对象带着 `change`：先落成变量（多余属性在变量上不触发新鲜度检查），再喂给哈希输入。
    const withChange = { ...common, change }
    expect(snapshotHashInput(withChange)).toEqual(common)
    expect(buildAnalysisSnapshotHash(snapshotHashInput(withChange))).toBe(buildAnalysisSnapshotHash(common))
  })

  it('canonicalizes snapshot caveat and missing-domain order', () => {
    const common = { profileId: 'crypto-market-analysis-v1', asOf: '2026-09-25T08:30:00.000Z', dataCutoff: '2026-09-25T08:30:00.000Z', facts: [], evidenceRefs: [] }
    expect(buildAnalysisSnapshotHash({ ...common, missingDomains: ['sentiment', 'macro'], caveats: ['b', 'a'] }))
      .toBe(buildAnalysisSnapshotHash({ ...common, missingDomains: ['macro', 'sentiment'], caveats: ['a', 'b'] }))
  })
})

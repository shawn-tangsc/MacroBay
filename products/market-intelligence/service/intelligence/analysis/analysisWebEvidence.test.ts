import { describe, expect, it, vi } from 'vitest'

import {
  ANALYSIS_WEB_EVIDENCE_TIMEOUT_MS,
  collectWebEvidence,
  webEvidenceFactOf,
  webEvidenceQueryOf,
  withWebEvidence,
  type WebEvidencePage
} from './analysisWebEvidence'

/**
 * 冻结前联网取证（用户 2026-12-06 23:3x，A 方案）。
 *
 * 四条硬判据：
 * 1. 只补**非数值**细节（URL / 标题 / 抓取时刻），读数一条都不许借这条路进快照；
 * 2. 抓到就进快照（fact + evidenceRef 同源，哈希包含它）；
 * 3. 抓不到**不许失败**：少一条 fact、往 caveats 写具名原因；
 * 4. 硬上限生效：超时按「够不着」处理，不是整条失败。
 */
const facts = [
  { metric: 'event-name', value: '核心 PCE 年率', subject: '美国' },
  { metric: 'actual', value: 3.3 }
] as const

const PAGE: WebEvidencePage = { url: 'https://example.gov/pce', title: 'Personal Income and Outlays, October 2026' }

describe('冻结前联网取证', () => {
  it('builds the query from the event identity, and skips it when there is none', () => {
    expect(webEvidenceQueryOf(facts as never)).toBe('美国 核心 PCE 年率 官方 预期')
    expect(webEvidenceQueryOf([{ metric: 'actual', value: 3.3 }])).toBeUndefined()
  })

  it('folds a fetched page into one non-numeric fact plus its evidence reference', () => {
    const outcome = webEvidenceFactOf({ page: PAGE, asOf: '2026-12-06T15:00:00.000Z', fetchedAt: '2026-12-06T15:00:05.000Z' })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.fact).toMatchObject({
      metric: 'official-page-detail', sourceId: 'web', unit: null, asOf: '2026-12-06T15:00:00.000Z'
    })
    // 非数值：value 是句子，URL 与抓取时刻都在里面，读者能核。
    expect(String(outcome.fact.value)).toContain('https://example.gov/pce')
    expect(String(outcome.fact.value)).toContain('2026-12-06T15:00:05.000Z')
    // 读数不许借这条路过桥。
    expect(String(outcome.fact.value)).not.toMatch(/\d+(\.\d+)?%/)
    expect(outcome.evidenceRef).toMatchObject({ sourceId: 'web', sourceLabel: '官方发布页' })
  })

  it('keeps the analysis alive when the lookup throws: no fact, one named caveat', async () => {
    const outcome = await collectWebEvidence({
      query: '美国 核心 PCE 年率 官方 预期',
      lookup: async () => { throw new Error('blocked') },
      asOf: '2026-12-06T15:00:00.000Z',
      now: () => '2026-12-06T15:00:01.000Z'
    })
    expect(outcome).toEqual({ ok: false, reason: 'web-unreachable' })

    const context = { facts: [facts[1]], evidenceRefs: [], caveats: [] as string[] }
    const merged = withWebEvidence(context, outcome)
    // 少一条 fact、多一条具名缺口，其它原样——整条分析照常出。
    expect(merged.facts).toHaveLength(1)
    expect(merged.evidenceRefs).toHaveLength(0)
    expect(merged.caveats).toEqual(['web-unreachable'])
  })

  it('treats the 8 second cap as "could not reach", and a zero cap aborts immediately', async () => {
    const outcome = await collectWebEvidence({
      query: 'q',
      lookup: () => new Promise<readonly WebEvidencePage[]>(() => { /* 永不返回 */ }),
      asOf: '2026-12-06T15:00:00.000Z',
      now: () => '2026-12-06T15:00:01.000Z',
      timeoutMs: 0
    })
    expect(outcome).toEqual({ ok: false, reason: 'web-timeout' })
    // 默认上限就是 8 秒（用户口径），改大改小都要在这里显形。
    expect(ANALYSIS_WEB_EVIDENCE_TIMEOUT_MS).toBe(8_000)
  })

  it('adds the fact and the reference together when the lookup succeeds', async () => {
    const lookup = vi.fn(async () => [PAGE])
    const outcome = await collectWebEvidence({
      query: 'q', lookup, asOf: '2026-12-06T15:00:00.000Z', now: () => '2026-12-06T15:00:01.000Z'
    })
    expect(lookup).toHaveBeenCalledTimes(1)
    const context = { facts: [] as unknown[], evidenceRefs: [] as unknown[], caveats: [] as string[] }
    const merged = withWebEvidence(context, outcome)
    expect(merged.facts).toHaveLength(1)
    expect(merged.evidenceRefs).toHaveLength(1)
    expect(merged.caveats).toEqual([])
  })

  it('says "no results" instead of inventing a page', async () => {
    const outcome = await collectWebEvidence({
      query: 'q', lookup: async () => [], asOf: '2026-12-06T15:00:00.000Z', now: () => '2026-12-06T15:00:01.000Z'
    })
    expect(outcome).toEqual({ ok: false, reason: 'web-no-results' })
  })
})

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { analysisInternalReasonCodes, readerVisibleTextDefect } from '../analysis-runtime/analysisReaderVisibleText'

/**
 * 读者可见正文里的三类机器写法（用户 2026-12-05 真机：`<details><summary>`、
 * `option-skew-query-unavailable`、`12-04T00:00Z`）。
 *
 * 判据只看形状，不读句子；这三条都不许退化成「禁词表」。
 */
describe('机器时刻只看正文，不看装时刻的结构字段', () => {
  it('accepts human-readable instants and timestamps kept in identity/metadata fields', () => {
    // 人话时刻：读者能读，不是缺陷。
    expect(readerVisibleTextDefect({ conclusion: { summary: '截至 2026-12-06 05:19 UTC，定价约 97%' } })).toBeUndefined()
    // 契约要求的结构时刻（失效条件指向某一刻）：带 ISO 是正确形状，不是「正文没格式化」。
    expect(readerVisibleTextDefect({ scenarios: [{ invalidation: { kind: 'instant', at: '2026-12-06T05:19:00.000Z' } }] })).toBeUndefined()
  })

  it('still rejects a machine instant written into the prose itself', () => {
    expect(readerVisibleTextDefect({ conclusion: { summary: '开于 2026-12-06T05:19Z 的发布之后' } }))
      .toMatchObject({ kind: 'raw-instant', value: '2026-12-06T05:19Z' })
  })
})

describe('读者可见正文的形状判据', () => {
  it('catches a folding tag, and does not fire on a comparison sign', () => {
    expect(readerVisibleTextDefect({ conclusion: { summary: '四、数据缺口</details> <details><summary><b>x</b>' } }))
      .toMatchObject({ kind: 'markup', value: '</details>' })
    // `a < b` 是算式，不是标签：标签名后面必须跟 `>` 或属性。
    expect(readerVisibleTextDefect({ conclusion: { summary: '成交量 a < b 时按区间对待。' } })).toBeUndefined()
  })

  it('catches a raw machine instant, and accepts the formatted way of saying the same day', () => {
    expect(readerVisibleTextDefect({ knownFacts: [{ statement: '每日简报给到 6（日线，12-04T00:00Z）。' }] }))
      .toMatchObject({ kind: 'raw-instant', value: '12-04T00:00Z' })
    expect(readerVisibleTextDefect({ knownFacts: [{ statement: '每日简报给到 6 篇（日线，12 月 4 日收盘）。' }] })).toBeUndefined()
  })

  it('catches every internal reason code in the closed set, and nothing else hyphenated', () => {
    for (const code of analysisInternalReasonCodes) {
      expect(readerVisibleTextDefect({ conclusion: { summary: `期权那一半返回 ${code}。` } }), code)
        .toMatchObject({ kind: 'internal-code', value: code })
    }
    // 英文里的连字符复合词不是码：闭集之外一个都不拦。
    expect(readerVisibleTextDefect({ conclusion: { summary: 'A risk-off session with year-end flows.' } })).toBeUndefined()
  })

  it('never reads reference keys as prose: resolved handles carry ISO in the id itself', () => {
    // 2026-12-06 真机：校验先把握手句柄解回真实 id，id 自带时刻，落在引用键上——读者看不到，不算正文。
    expect(readerVisibleTextDefect({
      knownFacts: [{ factId: 'f1', statement: '资金继续净流出。', evidenceRefs: ['query:cryptoetf-etf-flows:capital:BTC:etf-net-flow-5d-usd:2026-12-04T00:00:00.000Z:114'] }],
      marketReaction: [{ statement: '价格偏弱。', factIds: ['f1'], evidenceRefs: ['query:cryptoetf-etf-flows:capital:BTC:etf-net-flow-5d-usd:2026-12-04T00:00:00.000Z:114'] }],
      evidenceRefs: ['query:cryptoetf-etf-flows:capital:BTC:etf-net-flow-5d-usd:2026-12-04T00:00:00.000Z:114']
    })).toBeUndefined()
  })

  it('does not police identity values — an event key may legitimately carry an instant', () => {
    // `macro-calendar:official:2026-12-04T13:30:00.000Z` 是证据引用，不是读者读的句子。
    expect(readerVisibleTextDefect({
      knownFacts: [{ factId: 'mi-fact-1', statement: '这场发布在盘中落地。', evidenceRefIds: ['macro-calendar:official:2026-12-04T13:30:00.000Z'] }],
      directions: [{ horizon: 'short', direction: 'bullish', rationale: '短期偏多。', confidence: 'medium', evidenceRefIds: [] }]
    })).toBeUndefined()
  })

  it('keeps the closed set in step with the codes the contracts actually define', () => {
    // 漂移守卫：契约里每一条 `*-query-unavailable` 都必须在闭集里，闭集里也不许多出已经不存在的码。
    const contractsDir = join(import.meta.dirname, '..', '..', '..', 'contracts')
    const found = new Set<string>()
    for (const file of readdirSync(contractsDir)) {
      if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue
      for (const match of readFileSync(join(contractsDir, file), 'utf8').matchAll(/'([a-z0-9-]+-query-unavailable)'/gu)) found.add(match[1]!)
    }
    for (const code of found) expect(analysisInternalReasonCodes, code).toContain(code)
  })
})

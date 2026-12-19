import { expect, it } from 'vitest'

import { analysisSessionContext } from '@capabilities/market-open'

import { buildAnalysisMessages } from './analysisModelPrompt'
import { slotInstantAtOrBefore } from '@capabilities/market-open'
import type { EvidenceSnapshot } from '../../../contracts/marketAnalysisContracts'

/**
 * 盘口常态如何进入提示词（产品侧）：先验从 `@capabilities/market-open` 取，提示词组装留产品。
 * 纯数据的校验在 `capabilities/market-open/analysis/sessionOpenContext.test.ts`。
 */
const snapshot: EvidenceSnapshot = {
  id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', snapshotHash: 'snapshot-hash', asOf: '2026-10-14T09:05:00.000Z',
  dataCutoff: '2026-10-14T09:05:00.000Z', profileId: 'crypto-market-analysis-v1', facts: [], missingDomains: [],
  caveats: [], evidenceRefs: [], sourceHealth: [], createdAt: '2026-10-14T09:05:00.000Z',
  policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
}

const body = (session?: Parameters<typeof buildAnalysisMessages>[2]) =>
  JSON.parse(buildAnalysisMessages(snapshot, [], session)[1]!.content as string)

it('names the open a delayed catch-up is serving', () => {
  // 09:05 catching up the 00:00 open: the prompt must carry both instants, or the model reads the
  // current snapshot as the open's own state.
  const open = slotInstantAtOrBefore('us', new Date(2026, 9, 14, 9, 5), 'Asia/Shanghai')
  expect(open).toBe(new Date(2026, 9, 14, 0, 0).toISOString())
  const session = { brief: analysisSessionContext.us, openInstant: open! }
  expect(body(session).session).toMatchObject({ open: '美洲盘开盘（本机 24:00）', delayed: true })
  expect(body(session).session.analyzedAt).toBe(snapshot.asOf)
  expect(body(session).session.typical.tradingStyle).toBe(analysisSessionContext.us.typicalTradingStyle)
  expect(body(session).session.typical.checkpoints).toEqual([...analysisSessionContext.us.checkpoints])
})

it('adds the session rules and segment for an open, and nothing for any other run', () => {
  const session = { brief: analysisSessionContext.asia, openInstant: new Date(2026, 9, 14, 8, 0).toISOString() }
  const messages = buildAnalysisMessages(snapshot, [], session)
  expect(messages[0]!.content).toContain('session 段只是待检验的先验')
  expect(messages[1]!.content).toContain('亚洲盘开盘（本机 08:00）')

  // A manual or data-driven run has no open to reason about.
  expect(body()).not.toHaveProperty('session')
  expect(buildAnalysisMessages(snapshot)[0]!.content).not.toContain('session 段只是待检验的先验')
})

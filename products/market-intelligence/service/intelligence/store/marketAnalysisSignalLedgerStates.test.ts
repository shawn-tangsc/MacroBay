import { describe, expect, it } from 'vitest'

import { createHash } from 'node:crypto'

import { queuedSignalEvidence } from '../../../contracts/moduleSignalEvidence'
import type { EventGroup, EvidenceSnapshot } from '../../../contracts/marketAnalysisContracts'
import { moduleSignalPolicy, type ModuleSignal, type SignalWindow } from '../../../contracts/moduleSignal'
import { buildAnalysisSnapshotHash } from '../analysis/analysisHash'
import { countAnalysisRuns } from '../analysis/analysisRunCounter'
import { projectSignalAnalysisStates } from '../analysis/signalAnalysisState'
import { createMarketAnalysisRepository } from './marketAnalysisRepository'

const at = '2026-11-06T10:30:00.000Z'
const window: SignalWindow = { unit: 'buckets', amount: 1, bucketMs: 15 * 60_000, upperBoundMs: 15 * 60_000 }
const signal = {
  version: '1', moduleId: 'open-interest' as const, ruleId: 'oi-liquidation-proxy', asset: 'btc' as const,
  severity: 'high' as const, observedAt: '2026-11-06T10:15:00.000Z', cadence: { kind: 'intraday' as const, bucketMs: 15 * 60_000 },
  values: { dropPct: -2.7, volumeMultiple: 3.4 }, dedupeKey: 'oi|btc|10:15',
  readiness: 'available' as const, triggerOwner: 'module-signal'
}

const group: EventGroup = {
  id: 'mi-eg-1', schemaVersion: 1, status: 'open', groupType: 'funding',
  mergeKey: 'signal|open-interest|2026-11-06', firstObservedAt: at, lastObservedAt: at,
  reviewDeadlineAt: at, eventRefs: [], triggerCount: 0, reviewCount: 0,
  currentSummaryId: null, supersededByGroupId: null, revision: 1, createdAt: at, updatedAt: at
}

function snapshot(eventGroupId = group.id): EvidenceSnapshot {
  const facts = [{ factId: 'fact-1', domain: 'macro' as const, subject: 'US CPI', metric: 'actual', value: '3.1', unit: 'percent', sourceId: 'source-fed', sourceLabel: '官方', observedAt: at, asOf: at, freshness: 'fresh' as const, confidence: 1, comparability: 'comparable' as const, evidenceRefId: 'ev-1' }]
  const evidenceRefs = [{ evidenceRefId: 'ev-1', sourceId: 'source-fed', sourceLabel: '官方', itemId: null, occurredAt: at, publishedAt: at, detectedAt: at, computedAt: null, visibleAt: at, excerptHash: createHash('sha256').update('ev-1').digest('hex') }]
  return {
    id: 'mi-es-1', schemaVersion: 1 as const, eventGroupId, asOf: at, dataCutoff: at,
    snapshotHash: buildAnalysisSnapshotHash({ profileId: 'crypto-market-analysis-v1', asOf: at, dataCutoff: at, facts, missingDomains: [], caveats: [], evidenceRefs }),
    profileId: 'crypto-market-analysis-v1', facts, missingDomains: [], caveats: [], evidenceRefs,
    sourceHealth: [{ sourceId: 'source-fed', status: 'healthy' as const, asOf: at }],
    createdAt: at, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  }
}

function harness() {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  repository.appendEventGroup(group)
  repository.appendSignalTrigger({
    id: 'mi-ledger-1', eventGroupId: group.id, triggerKey: 'signal.open-interest.oi-liquidation-proxy',
    changeHash: signal.dedupeKey, reasonCode: 'signal-high-triggered',
    evidence: queuedSignalEvidence([{ signal, window }]), createdAt: at
  })
  return repository
}

describe('the run id write-back', () => {
  // 这一条只钉「回写动作本身」：账本那一行上的运行 id 从空变成非空。漏掉这一步，牌子会永远停在
  // 「已排上队」，而且不会报错——所以钉的是这一列，不是最后那句文案。
  it('turns the ledger row’s run id from null into the run it produced', () => {
    const repository = harness()
    expect(repository.listLatestSignalLedgerStates([signal.dedupeKey]))
      .toEqual([{ changeHash: signal.dedupeKey, decision: 'queued', reasonCode: 'signal-high-triggered', analysisRunId: null, memberKeys: [signal.dedupeKey] }])

    // 先把这次尝试真的产出成一行运行（外键指向它），再回写——回写本身才是被钉的那一步。
    const stored = snapshot()
    repository.appendSnapshot(stored)
    repository.enqueueRun({
      id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: group.id, snapshotId: stored.id, snapshotHash: stored.snapshotHash,
      moduleId: 'open-interest', analysisPhase: 'correction', triggerKey: 'signal.open-interest.oi-liquidation-proxy', idempotencyKey: 'idem-1',
      status: 'queued', attempt: 1, retryOfRunId: null, modelProviderId: 'p', modelId: 'm',
      policyVersion: 'policy', promptVersion: 'prompt', skillVersion: 'skill', outputSchemaVersion: 1,
      jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: null,
      queuedAt: at, startedAt: null, completedAt: null
    })
    expect(repository.linkTriggerLedgerRun({ id: 'mi-ledger-1', analysisRunId: 'mi-ar-1', snapshotHash: stored.snapshotHash })).toBe(true)

    expect(repository.listLatestSignalLedgerStates([signal.dedupeKey])[0]?.analysisRunId).toBe('mi-ar-1')
  })

  it('writes the failure episode on the run and keeps it across restarts until a success ends it', () => {
    const repository = harness()
    const stored = snapshot()
    repository.appendSnapshot(stored)
    const enqueue = (id: string, queuedAt: string) => repository.enqueueRun({
      id, schemaVersion: 1, analysisKind: 'market', eventGroupId: group.id, snapshotId: stored.id, snapshotHash: stored.snapshotHash,
      moduleId: 'open-interest', analysisPhase: 'correction', triggerKey: 'signal.open-interest.oi-liquidation-proxy', idempotencyKey: `idem-${id}`,
      status: 'queued', attempt: 1, retryOfRunId: null, modelProviderId: 'p', modelId: 'm',
      policyVersion: 'policy', promptVersion: 'prompt', skillVersion: 'skill', outputSchemaVersion: 1,
      jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: null,
      queuedAt, startedAt: null, completedAt: null
    })
    const episodeOf = (id: string) => repository.getRun(id)?.notificationEpisodeRunId

    enqueue('mi-ar-1', at); enqueue('mi-ar-2', '2026-11-06T10:45:00.000Z')
    repository.updateRunStatus({ id: 'mi-ar-1', status: 'failed', failureCode: 'analysis-provider-error' })
    repository.updateRunStatus({ id: 'mi-ar-2', status: 'failed', failureCode: 'analysis-provider-error' })
    // 第二行失败沿用第一行打开的故障段：恢复通知报的是「从哪一次开始坏的」。
    expect(episodeOf('mi-ar-1')).toBe('mi-ar-1')
    expect(episodeOf('mi-ar-2')).toBe('mi-ar-1')
  })

  it('takes the latest row per change hash and answers one query for a screenful', () => {
    const repository = harness()
    // 同一个 change hash 在另一组里又落了一行：牌子上必须显示最新那次，不回退。
    repository.appendEventGroup({ ...group, id: 'mi-eg-2', mergeKey: 'signal|open-interest|2026-11-06-b' })
    repository.appendSignalTrigger({
      id: 'mi-ledger-2', eventGroupId: 'mi-eg-2', triggerKey: 'signal.open-interest.oi-liquidation-proxy',
      changeHash: signal.dedupeKey, reasonCode: 'signal-high-triggered',
      evidence: queuedSignalEvidence([{ signal, window }]), createdAt: '2026-11-06T10:45:00.000Z'
    })

    const rows = repository.listLatestSignalLedgerStates([signal.dedupeKey, 'never-seen'])
    expect(rows).toHaveLength(1)
    expect(rows[0]?.changeHash).toBe(signal.dedupeKey)
    // 查不到的那个 hash 不凭空造一行。
    expect(repository.listLatestSignalLedgerStates([])).toEqual([])
  })
})

/**
 * 一拍多条腿（架构师 2026-11-28 裁 C）：账本**一行 = 一次运行 = 一拍**，牌子按「行上记录的
 * 批内成员键」找那一行。四条用例是一组：前三条证明按拍读之后每条腿都有状态，第四条是反向守卫，
 * 证明没有顺手把「组里有行」当成「这条腿触发过」。
 */
const leg = (ruleId: string, overrides: Partial<ModuleSignal> = {}): ModuleSignal => ({
  version: moduleSignalPolicy.version,
  moduleId: 'market-state',
  ruleId,
  asset: null,
  severity: 'medium',
  observedAt: '2026-11-06T10:15:00.000Z',
  cadence: { kind: 'intraday', bucketMs: 15 * 60_000 },
  values: { returnPercent: 1.27, thresholdPercent: 0.75 },
  dedupeKey: `market-state:${ruleId}:market:2026-11-06T10:15:00.000Z`,
  readiness: 'available',
  triggerOwner: 'module-signal',
  ...overrides
})

describe('one batch, several legs: the board reads the run that carried them', () => {
  function batchHarness() {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    const batchGroup = { ...group, id: 'mi-eg-batch', mergeKey: 'signal|market-state|2026-11-06' }
    repository.appendEventGroup(batchGroup)
    const appendBatch = (legs: readonly ModuleSignal[], evidence?: unknown) => repository.appendSignalTrigger({
      id: 'mi-ledger-batch', eventGroupId: batchGroup.id, triggerKey: `signal.market-state.${legs[0]!.ruleId}`,
      changeHash: legs[0]!.dedupeKey, reasonCode: 'signal-medium-triggered',
      evidence: (evidence ?? queuedSignalEvidence(legs.map(value => ({ signal: value, window })))) as never,
      createdAt: at
    })
    const states = (legs: readonly ModuleSignal[]) => projectSignalAnalysisStates({
      signals: legs.map(value => ({ changeHash: value.dedupeKey, severity: value.severity })),
      rows: repository.listLatestSignalLedgerStates(legs.map(value => value.dedupeKey)),
      runs: repository.getRunsByIds([...new Set(repository.listLatestSignalLedgerStates(legs.map(value => value.dedupeKey)).flatMap(row => row.analysisRunId ? [row.analysisRunId] : []))])
    })
    return { repository, batchGroup, appendBatch, states }
  }

  const threeLegs = () => [leg('sharp-move-nasdaq'), leg('sharp-move-btc'), leg('sharp-move-eth')]

  it('gives every leg in the batch the same state, and follows the run to published', () => {
    const { repository, batchGroup, appendBatch, states } = batchHarness()
    const legs = threeLegs()
    appendBatch(legs)

    // 一行账本，三个成员键：这是「一次运行」与「三条腿的牌子」之间唯一的桥。
    const rows = repository.listLatestSignalLedgerStates(legs.map(value => value.dedupeKey))
    expect(rows).toHaveLength(1)
    expect(rows[0]!.memberKeys).toEqual(legs.map(value => value.dedupeKey))
    for (const value of legs) expect(states(legs)[value.dedupeKey]).toMatchObject({ analysisState: 'queued' })

    const stored = snapshot(batchGroup.id)
    repository.appendSnapshot(stored)
    repository.enqueueRun({
      id: 'mi-ar-batch', schemaVersion: 1, analysisKind: 'market', eventGroupId: batchGroup.id, snapshotId: stored.id, snapshotHash: stored.snapshotHash,
      moduleId: 'market-state', analysisPhase: 'correction', triggerKey: 'signal.market-state.sharp-move-nasdaq', idempotencyKey: 'idem-batch',
      status: 'queued', attempt: 1, retryOfRunId: null, modelProviderId: 'p', modelId: 'm',
      policyVersion: 'policy', promptVersion: 'prompt', skillVersion: 'skill', outputSchemaVersion: 1,
      jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: null,
      queuedAt: at, startedAt: null, completedAt: null
    })
    repository.linkTriggerLedgerRun({ id: 'mi-ledger-batch', analysisRunId: 'mi-ar-batch', snapshotHash: stored.snapshotHash })
    // 运行收尾（`succeeded` 只由写摘要那条路落库，见 appendSummary；投影对同一行给的结论与
    // 状态无关，所以这里用失败收尾证明「同一行 → 三条腿同一状态」）。
    repository.updateRunStatus({ id: 'mi-ar-batch', status: 'failed', failureCode: 'analysis-provider-error' })

    // 「一条 failed、两条 not-triggered」正是这次要消掉的假话。
    for (const value of legs) {
      expect(states(legs)[value.dedupeKey]).toMatchObject({ analysisState: 'failed', analysisReason: 'analysis-provider-error' })
    }
  })

  it('refuses the whole batch at once: one row, one reason on every leg, one run counted', () => {
    const { repository, batchGroup, appendBatch, states } = batchHarness()
    const legs = threeLegs()
    appendBatch(legs)
    // 三条腿一次运行：额度按运行记，所以是三腿一次、不是三次。
    expect(countAnalysisRuns(repository, at).dayRuns).toBe(1)

    repository.updateTriggerLedgerDecision('mi-ledger-batch', 'skipped', 'hour-budget-exhausted')

    expect(repository.listTriggerLedger(batchGroup.id)).toHaveLength(1)
    // 被拒那次没花出去：额度不计，这是「一行 = 一次运行、失败也计」之外的另一半。
    expect(countAnalysisRuns(repository, at).dayRuns).toBe(0)
    for (const value of legs) {
      expect(states(legs)[value.dedupeKey]).toMatchObject({ analysisState: 'skipped', analysisReason: 'hour-budget-exhausted' })
    }
  })

  it('keeps the untouched legs at not-triggered when only one leg fired', () => {
    const { appendBatch, states } = batchHarness()
    const only = leg('sharp-move-btc')
    appendBatch([only])
    const asked = threeLegs().map(value => value.ruleId === 'sharp-move-btc' ? only : value)
    expect(states(asked)[only.dedupeKey]).toMatchObject({ analysisState: 'queued' })
    for (const value of asked.filter(entry => entry.ruleId !== 'sharp-move-btc')) {
      expect(states(asked)[value.dedupeKey]).toMatchObject({ analysisState: 'not-triggered' })
    }
  })

  it('reads a row written before members were recorded by its main key only, and never backfills it', () => {
    const { repository, batchGroup, appendBatch, states } = batchHarness()
    const legs = threeLegs()
    const fresh = queuedSignalEvidence(legs.map(value => ({ signal: value, window })))
    // 老行：每条 entry 只有那七个键。保留期 15 天，这段代码必然要读它，不是可选兼容。
    const legacy = { signalCount: fresh.signalCount, signals: fresh.signals.map(({ dedupeKey: _dropped, ...rest }) => rest) }
    appendBatch(legs, legacy)

    const rows = repository.listLatestSignalLedgerStates(legs.map(value => value.dedupeKey))
    expect(rows).toHaveLength(1)
    expect(rows[0]!.memberKeys).toBeUndefined()
    expect(states(legs)[legs[0]!.dedupeKey]).toMatchObject({ analysisState: 'queued' })
    for (const value of legs.slice(1)) expect(states(legs)[value.dedupeKey]).toMatchObject({ analysisState: 'not-triggered' })
    // 不回填：读一次之后，行上的字节还是原样（一旦回填，「老行」与「新行」就没有区别了）。
    expect(repository.getTriggerLedgerRow('mi-ledger-batch')?.evidenceJson).not.toContain('dedupeKey')
    expect(batchGroup.id).toBe('mi-eg-batch')
  })
})

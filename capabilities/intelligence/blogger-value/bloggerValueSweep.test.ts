import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { RawIntelligenceRecord } from '@capabilities/data-sources'

import type { LeadHandoffWrite } from '../contracts/monkeyHandoff'
import { createMonkeyHandoffStore } from '../store/monkeyHandoffStore'
import { createMonkeyLeadJudgmentStore } from '../store/monkeyLeadJudgmentStore'
import { createMonkeyPostValueStore } from '../store/monkeyPostValueStore'
import { createBloggerMetricsStore } from '../store/bloggerMetricsStore'
import { xBloggerRawRecordOf, type XBloggerPost } from '../x-bloggers/xBloggersParser'
import { runBloggerValueSweep } from './bloggerValueSweep'
import type {
  BloggerValueAskPort,
  BloggerValueDerivedPurgePort,
  BloggerValueRawRemovalPort,
  BloggerValueSweepDeps
} from './bloggerValueTypes'

const NOW = '2026-12-25T00:00:00.000Z'
const DAY = 24 * 60 * 60 * 1000
const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function post(id: string, text: string, overrides: Partial<XBloggerPost> = {}): XBloggerPost {
  return {
    id,
    handle: 'EmberCN',
    postedAt: '2026-12-24T10:00:00.000Z',
    url: `https://x.com/EmberCN/status/${id}`,
    text,
    mediaCount: 1,
    ...overrides
  }
}

function leadWrite(handoffId: string, sourceKind: 'hot-topic' | 'x-post'): LeadHandoffWrite {
  return {
    handoffId,
    handoffKind: 'lead',
    sourceKind,
    sourceRef: sourceKind === 'x-post'
      ? { handle: '@EmberCN', postId: handoffId.slice('x-post:'.length), postedAt: '2026-12-24T10:00:00.000Z' }
      : { topicTag: '#Fed', rank: 1, capturedAt: '2026-12-24T10:00:00.000Z' },
    title: handoffId,
    reason: '可能影响价格交易',
    firstSeenAt: '2026-12-24T10:00:00.000Z',
    dataCutoff: '2026-12-24T10:00:00.000Z',
    affectedInstruments: [],
    ...(sourceKind === 'x-post' ? { fact: '原帖正文' } : {})
  }
}

function fakeRawStore() {
  const records = new Map<string, RawIntelligenceRecord>()
  let sequence = 0
  const append = (entry: XBloggerPost, detectedAt: string): RawIntelligenceRecord => {
    const input = xBloggerRawRecordOf({ config: { sourceId: 'x-bloggers' } as never, runId: 'run-1', post: entry })
    const record: RawIntelligenceRecord = {
      ...input,
      rawRecordId: `raw-${++sequence}`,
      detectedAt,
      processingOwner: input.processingOwner ?? 'generic-intelligence',
      processingState: input.processingState ?? 'received',
      storageTier: input.storageTier ?? 'hot',
      archiveStatus: input.archiveStatus ?? 'none'
    }
    records.set(record.rawRecordId, record)
    return record
  }
  const deleteRawRecordsByIds: NonNullable<BloggerValueRawRemovalPort['deleteRawRecordsByIds']> = (ids) => {
    const deletedIds: string[] = []
    const skippedIds: string[] = []
    for (const id of ids) {
      if (records.delete(id)) deletedIds.push(id)
      else skippedIds.push(id)
    }
    return { deletedIds, deletedPayloadFiles: deletedIds.length, skippedIds }
  }
  return {
    records,
    append,
    rawStore: {
      listBySourceId: (sourceId: string) => [...records.values()].filter((record) => record.sourceId === sourceId),
      readPayloadBody: (record: RawIntelligenceRecord) =>
        record.payloadBody === undefined ? { state: 'missing' as const } : { state: 'inline' as const, body: record.payloadBody },
      getRawRecord: (id: string) => records.get(id)
    },
    removal: { deleteRawRecordsByIds } satisfies BloggerValueRawRemovalPort
  }
}

function defaultAsk(messages: readonly Readonly<{ role: 'system' | 'user'; content: string }>[]) {
  const content = messages[0]?.content ?? ''
  if (content.includes('ASK_FAIL')) return Promise.resolve({ ok: false as const, code: 'model-timeout' })
  if (content.includes('ASK_UNPARSE')) return Promise.resolve({ ok: true as const, text: '保留，因为…' })
  return Promise.resolve({ ok: true as const, text: content.includes('DROP') ? '淘汰' : '保留' })
}

function harness(
  posts: readonly Readonly<{ post: XBloggerPost; detectedAt: string }>[],
  overrides: Readonly<{
    ask?: BloggerValueAskPort
    rawRemoval?: BloggerValueRawRemovalPort
    derivedPurge?: BloggerValueDerivedPurgePort
    now?: () => string
  }> = {}
) {
  const raw = fakeRawStore()
  const rawIdByPost = new Map<string, string>()
  for (const entry of posts) rawIdByPost.set(entry.post.id, raw.append(entry.post, entry.detectedAt).rawRecordId)
  const valueStore = createMonkeyPostValueStore(':memory:')
  const metricsStore = createBloggerMetricsStore(':memory:')
  const leadJudgmentStore = createMonkeyLeadJudgmentStore(':memory:')
  const handoffStore = createMonkeyHandoffStore(':memory:', { now: () => NOW })
  const dataDir = mkdtempSync(join(tmpdir(), 'blogger-value-sweep-'))
  dirs.push(dataDir)
  const ask = vi.fn(overrides.ask ?? defaultAsk)
  const taskLabels: string[] = []
  const runTask = async <T,>(label: string, work: () => Promise<T>): Promise<T> => {
    taskLabels.push(label)
    return work()
  }
  const derivedCalls: string[][] = []
  const removedDerived = new Set<string>()
  const derivedPurge = overrides.derivedPurge ?? {
    purgeDerivedForRawRecords: async (ids: readonly string[]) => {
      derivedCalls.push([...ids])
      const newly = ids.filter((id) => !removedDerived.has(id))
      for (const id of newly) removedDerived.add(id)
      return {
        removedItemIds: newly.map((id) => `item-${id}`),
        removedRevisions: newly.length,
        removedAssessments: newly.length,
        removedImpacts: 0,
        removedSignals: 0
      }
    }
  }
  let currentNow = NOW
  const now = overrides.now ?? (() => currentNow)
  const deps: BloggerValueSweepDeps = {
    now,
    dataDir,
    valueStore,
    readRawRecord: raw.rawStore.getRawRecord,
    findCurrentRawRecord: (postId) =>
      [...raw.records.values()].find((record) => record.sourceId === 'x-bloggers' && record.sourceDedupeKey === `x:post:${postId}`),
    readPayloadBody: raw.rawStore.readPayloadBody,
    rawRemoval: overrides.rawRemoval ?? raw.removal,
    derivedPurge,
    leadJudgmentStore,
    handoffStore,
    metricsStore,
    listRawRecords: () => raw.rawStore.listBySourceId('x-bloggers'),
    ask: ask as unknown as BloggerValueAskPort,
    runTask,
    batchId: 'batch-1',
    log: vi.fn()
  }
  return {
    raw,
    rawIdByPost,
    valueStore,
    leadJudgmentStore,
    handoffStore,
    dataDir,
    ask,
    runTask,
    taskLabels,
    derivedCalls,
    deps,
    setNow: (value: string) => { currentNow = value }
  }
}

describe('博主帖信息价值闸门一轮', () => {
  it('keep 保留原数据与 lead；drop 备份后删 raw/payload/派生/lead/handoff，并写审计与清理状态', async () => {
    const h = harness([
      { post: post('keep-1', 'KEEP 有信息量的分析'), detectedAt: '2026-12-24T10:00:00.000Z' },
      { post: post('drop-1', 'DROP 圣诞盲盒推广'), detectedAt: '2026-12-24T11:00:00.000Z' }
    ])
    h.leadJudgmentStore.record({
      key: 'x-post:keep-1', contentSig: 'keep-1', affects: false, affectedSymbols: [], gaps: [], judgedAt: NOW
    })
    h.leadJudgmentStore.record({
      key: 'x-post:drop-1', contentSig: 'drop-1', affects: true, reason: '推广', affectedSymbols: [], gaps: [], judgedAt: NOW
    })
    h.handoffStore.upsert(leadWrite('x-post:keep-1', 'x-post'))
    h.handoffStore.upsert(leadWrite('x-post:drop-1', 'x-post'))
    h.handoffStore.upsert(leadWrite('hot:fed', 'hot-topic'))

    const summary = await runBloggerValueSweep(h.deps)
    expect(summary).toMatchObject({ judged: 2, keep: 1, drop: 1, cleaned: 1, pending: 0, failed: 0 })
    expect(h.ask).toHaveBeenCalledTimes(2)
    expect(h.taskLabels).toEqual(['value', 'value'])

    expect(h.valueStore.getVerdict('x-post:keep-1')).toMatchObject({ verdict: 'keep', cleanupState: 'none' })
    expect(h.valueStore.getVerdict('x-post:drop-1')).toMatchObject({ verdict: 'drop', cleanupState: 'done' })
    expect(h.raw.records.has(h.rawIdByPost.get('keep-1')!)).toBe(true)
    expect(h.raw.records.has(h.rawIdByPost.get('drop-1')!)).toBe(false)
    // 判出 drop 立即清理一次；同轮 done drop 幂等复扫再按 key 调一次（命中 0，不记审计）。
    expect(h.derivedCalls).toEqual([[h.rawIdByPost.get('drop-1')!], [h.rawIdByPost.get('drop-1')!]])
    // keep 帖的 lead 判定/handoff 不受损；drop 帖的 x-post lead 被删；hot-topic lead 不动。
    expect(h.leadJudgmentStore.get('x-post:keep-1')).toBeDefined()
    expect(h.leadJudgmentStore.get('x-post:drop-1')).toBeUndefined()
    expect(h.handoffStore.queryLeadsFiltered({}, () => true).items.map((item) => item.handoffId).sort()).toEqual(['hot:fed', 'x-post:keep-1'])

    const backupPath = join(h.dataDir, 'backups', 'blogger-value-purge', 'batch-1', 'drop-1.json')
    expect(existsSync(backupPath)).toBe(true)
    expect(statSync(backupPath).mode & 0o777).toBe(0o600)
    const backup = JSON.parse(readFileSync(backupPath, 'utf8')) as Record<string, unknown>
    expect(backup).toMatchObject({ postKey: 'x-post:drop-1', postId: 'drop-1', verdict: 'drop', batchId: 'batch-1' })
    expect(backup.rawRecord).toBeDefined()
    expect(backup.payloadBody).toContain('DROP 圣诞盲盒推广')
    expect(backup.leadJudgment).toMatchObject({ key: 'x-post:drop-1' })
    expect(backup.handoffLead).toMatchObject({ handoffId: 'x-post:drop-1' })

    const actions = h.valueStore.listAudit({ postKey: 'x-post:drop-1' }).map((entry) => entry.action)
    expect(actions).toEqual([
      'verdict-recorded', 'backup-written', 'raw-deleted', 'payload-deleted',
      'pipeline-derived-deleted', 'lead-judgment-deleted', 'handoff-lead-deleted', 'cleanup-completed'
    ])
  })

  it('ask 失败/不可解析：不写 verdict、不删、不展示；退避 5m/15m，3 次后保持未判不再调', async () => {
    const h = harness([{ post: post('bad-1', 'ASK_FAIL 内容'), detectedAt: '2026-12-24T10:00:00.000Z' }])
    const first = await runBloggerValueSweep(h.deps)
    expect(first).toMatchObject({ judged: 0, failed: 1, exhausted: 0 })
    expect(h.ask).toHaveBeenCalledTimes(1)
    expect(h.valueStore.getVerdict('x-post:bad-1')).toBeUndefined()
    expect(h.raw.records.size).toBe(1)
    expect(h.valueStore.getAttempt('x-post:bad-1')).toMatchObject({
      attempts: 1, lastError: 'ask-failed', nextAttemptAt: new Date(Date.parse(NOW) + 5 * 60_000).toISOString()
    })

    h.setNow(new Date(Date.parse(NOW) + 60_000).toISOString())
    await runBloggerValueSweep(h.deps)
    expect(h.ask).toHaveBeenCalledTimes(1) // 退避中不调

    h.setNow(new Date(Date.parse(NOW) + 5 * 60_000).toISOString())
    const second = await runBloggerValueSweep(h.deps)
    expect(second).toMatchObject({ failed: 1 })
    expect(h.ask).toHaveBeenCalledTimes(2)
    expect(h.valueStore.getAttempt('x-post:bad-1')).toMatchObject({ attempts: 2, nextAttemptAt: new Date(Date.parse(NOW) + 20 * 60_000).toISOString() })

    h.setNow(new Date(Date.parse(NOW) + 20 * 60_000).toISOString())
    await runBloggerValueSweep(h.deps)
    expect(h.ask).toHaveBeenCalledTimes(3)
    expect(h.valueStore.getAttempt('x-post:bad-1')?.attempts).toBe(3)

    h.setNow(new Date(Date.parse(NOW) + 60 * 60_000).toISOString())
    const exhausted = await runBloggerValueSweep(h.deps)
    expect(exhausted).toMatchObject({ failed: 0, exhausted: 1 })
    expect(h.ask).toHaveBeenCalledTimes(3)
    expect(h.valueStore.getVerdict('x-post:bad-1')).toBeUndefined()
    expect(h.raw.records.size).toBe(1)
  })

  it('不可解析同样记失败且不删；连续 3 次失败停本轮（不继续刷模型）', async () => {
    const h = harness([
      { post: post('unparse-1', 'ASK_UNPARSE 一'), detectedAt: '2026-12-24T13:00:00.000Z' },
      { post: post('fail-1', 'ASK_FAIL 二'), detectedAt: '2026-12-24T12:00:00.000Z' },
      { post: post('fail-2', 'ASK_FAIL 三'), detectedAt: '2026-12-24T11:00:00.000Z' },
      { post: post('keep-1', 'KEEP 四'), detectedAt: '2026-12-24T10:00:00.000Z' }
    ])
    const summary = await runBloggerValueSweep(h.deps)
    expect(summary).toMatchObject({ judged: 0, failed: 3 })
    expect(h.ask).toHaveBeenCalledTimes(3)
    expect(h.valueStore.getAttempt('x-post:unparse-1')?.lastError).toBe('unparseable')
    // 第 4 帖（最早抓到）还没被问到：连续失败停轮。
    expect(h.valueStore.getAttempt('x-post:keep-1')).toBeUndefined()
    expect(h.raw.records.size).toBe(4)
  })

  it('清理中途失败：保持 pending，下轮不调模型续跑（raw/派生逐步成功）且备份只写一次', async () => {
    let rawAttempts = 0
    let derivedAttempts = 0
    let rawTarget: ReturnType<typeof fakeRawStore> | undefined
    const h = harness([{ post: post('drop-1', 'DROP 推广'), detectedAt: '2026-12-24T10:00:00.000Z' }], {
      rawRemoval: {
        deleteRawRecordsByIds: (ids, options) => {
          rawAttempts += 1
          if (rawAttempts === 1) throw new Error('raw-delete-failed')
          return rawTarget!.removal.deleteRawRecordsByIds!(ids, options)
        }
      },
      derivedPurge: {
        purgeDerivedForRawRecords: async (ids) => {
          derivedAttempts += 1
          if (derivedAttempts === 1) throw new Error('derived-purge-failed')
          return { removedItemIds: ids.map((id) => `item-${id}`), removedRevisions: 0, removedAssessments: 0, removedImpacts: 0, removedSignals: 0 }
        }
      }
    })
    rawTarget = h.raw

    const first = await runBloggerValueSweep(h.deps)
    expect(first).toMatchObject({ drop: 1, cleaned: 0, pending: 1 })
    expect(h.valueStore.getVerdict('x-post:drop-1')).toMatchObject({ cleanupState: 'pending' })
    expect(h.raw.records.size).toBe(1)
    expect(h.ask).toHaveBeenCalledTimes(1)

    const second = await runBloggerValueSweep(h.deps)
    expect(second).toMatchObject({ judged: 0, cleaned: 0, pending: 1 })
    expect(h.valueStore.getVerdict('x-post:drop-1')).toMatchObject({ cleanupState: 'pending' })
    expect(h.raw.records.size).toBe(0) // raw 已删，派生失败留在 pending
    expect(h.ask).toHaveBeenCalledTimes(1) // 不再问模型

    const third = await runBloggerValueSweep(h.deps)
    expect(third).toMatchObject({ judged: 0, cleaned: 1, pending: 0 })
    expect(h.valueStore.getVerdict('x-post:drop-1')).toMatchObject({ cleanupState: 'done' })
    expect(h.ask).toHaveBeenCalledTimes(1)
    expect(h.valueStore.listAudit({ postKey: 'x-post:drop-1', action: 'backup-written' })).toHaveLength(1)
    expect(h.valueStore.listAudit({ postKey: 'x-post:drop-1', action: 'cleanup-completed' })).toHaveLength(1)
  })

  it('done drop 复扫：晚写出的派生被再次清掉并记审计；无命中时不刷审计', async () => {
    let late = false
    const h = harness([{ post: post('drop-1', 'DROP 推广'), detectedAt: '2026-12-24T10:00:00.000Z' }], {
      derivedPurge: {
        purgeDerivedForRawRecords: async (ids) => {
          if (late) {
            return { removedItemIds: ids.map((id) => `late-item-${id}`), removedRevisions: 0, removedAssessments: 0, removedImpacts: 0, removedSignals: 0 }
          }
          return { removedItemIds: [], removedRevisions: 0, removedAssessments: 0, removedImpacts: 0, removedSignals: 0 }
        }
      }
    })
    await runBloggerValueSweep(h.deps)
    expect(h.valueStore.getVerdict('x-post:drop-1')).toMatchObject({ cleanupState: 'done' })
    const auditsAfterCleanup = h.valueStore.listAudit({ postKey: 'x-post:drop-1' }).length

    late = true
    const rescan = await runBloggerValueSweep(h.deps)
    expect(rescan).toMatchObject({ rescanned: 1, rescanRemoved: 1, judged: 0 })
    expect(h.valueStore.listAudit({ postKey: 'x-post:drop-1', action: 'pipeline-derived-deleted' })).toHaveLength(2)
    expect(h.ask).toHaveBeenCalledTimes(1)

    late = false
    const quiet = await runBloggerValueSweep(h.deps)
    expect(quiet).toMatchObject({ rescanned: 1, rescanRemoved: 0 })
    expect(h.valueStore.listAudit({ postKey: 'x-post:drop-1' }).length).toBe(auditsAfterCleanup + 1)
  })

  it('保留期清理：过期判定/审计/备份被清，pending drop 与未过期项保留，并记 pruned 审计', async () => {
    // 清理一直失败 → pending drop 必须留着（不能被保留期清理误删）。
    const h = harness([], {
      rawRemoval: { deleteRawRecordsByIds: () => { throw new Error('raw-delete-failed') } }
    })
    const old = new Date(Date.parse(NOW) - 40 * DAY).toISOString()
    h.valueStore.recordVerdict({
      postKey: 'x-post:old-keep', postId: 'old-keep', verdict: 'keep', contentSig: 's',
      judgedAt: old, cleanupState: 'none', now: old
    })
    h.valueStore.recordVerdict({
      postKey: 'x-post:old-drop-pending', postId: 'old-drop-pending', verdict: 'drop', contentSig: 's',
      judgedAt: old, rawRecordId: 'raw-old', cleanupState: 'pending', now: old
    })
    h.valueStore.appendAudit({ at: old, postKey: 'x-post:old-keep', action: 'verdict-recorded' })
    const oldDir = join(h.dataDir, 'backups', 'blogger-value-purge', 'old-batch')
    mkdirSync(oldDir, { recursive: true })
    const oldFile = join(oldDir, 'old.json')
    writeFileSync(oldFile, '{}')
    utimesSync(oldFile, (Date.parse(NOW) - 40 * DAY) / 1000, (Date.parse(NOW) - 40 * DAY) / 1000)

    const summary = await runBloggerValueSweep(h.deps)
    expect(summary.pruned).toMatchObject({ backups: 1, verdicts: 1, audits: 1 })
    expect(h.valueStore.getVerdict('x-post:old-keep')).toBeUndefined()
    expect(h.valueStore.getVerdict('x-post:old-drop-pending')).toBeDefined()
    expect(existsSync(oldFile)).toBe(false)
    expect(h.valueStore.listAudit({ action: 'pruned' })).toHaveLength(1)
  })

  it('drop 帖清理后被重新采集：再 sweep 按当前 raw 清掉（不调模型、不新写 verdict），二次 sweep 删 0 幂等', async () => {
    const h = harness([{ post: post('drop-1', 'DROP 推广'), detectedAt: '2026-12-24T10:00:00.000Z' }])
    await runBloggerValueSweep(h.deps)
    expect(h.raw.records.size).toBe(0)
    expect(h.valueStore.getVerdict('x-post:drop-1')).toMatchObject({ cleanupState: 'done' })
    expect(h.ask).toHaveBeenCalledTimes(1)
    const rawAuditsAfterFirst = h.valueStore.listAudit({ postKey: 'x-post:drop-1', action: 'raw-deleted' }).length

    // 同一帖被 /media 重新采集：新 rawRecordId，同一去重键 x:post:drop-1。
    const recollected = h.raw.append(post('drop-1', 'DROP 推广'), '2026-12-24T11:00:00.000Z')
    expect(recollected.rawRecordId).not.toBe(h.rawIdByPost.get('drop-1'))
    expect(h.raw.records.size).toBe(1)

    const second = await runBloggerValueSweep(h.deps)
    expect(second).toMatchObject({ judged: 0, rescanned: 1, rescanRemoved: 1 })
    expect(h.ask).toHaveBeenCalledTimes(1) // 不调模型
    expect(h.raw.records.size).toBe(0)
    expect(h.valueStore.getVerdict('x-post:drop-1')).toMatchObject({
      cleanupState: 'done',
      rawRecordId: recollected.rawRecordId
    })
    expect(h.valueStore.listAudit({ postKey: 'x-post:drop-1', action: 'raw-deleted' })).toHaveLength(rawAuditsAfterFirst + 1)
    expect(h.valueStore.listAudit({ postKey: 'x-post:drop-1', action: 'verdict-recorded' })).toHaveLength(1)
    expect(h.valueStore.listAudit({ postKey: 'x-post:drop-1', action: 'verdict-replaced' })).toHaveLength(0)

    const third = await runBloggerValueSweep(h.deps)
    expect(third).toMatchObject({ rescanned: 1, rescanRemoved: 0 })
    expect(h.raw.records.size).toBe(0)
    expect(h.valueStore.listAudit({ postKey: 'x-post:drop-1', action: 'raw-deleted' })).toHaveLength(rawAuditsAfterFirst + 1)
  })
})

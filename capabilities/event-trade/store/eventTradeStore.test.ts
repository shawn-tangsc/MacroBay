import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { priceBasisFor } from '../application/assetConfig'
import type { EventTradeRevision, EventTradeReviewRecord } from '../contracts/eventTradeRecords'
import { createEventTradeSqliteStore, eventTradeStorePolicy, type EventTradeStore } from './eventTradeStore'

const dirs: string[] = []
const opened: EventTradeStore[] = []

function open(): EventTradeStore {
  const dir = mkdtempSync(join(tmpdir(), 'mi-event-trade-'))
  dirs.push(dir)
  const store = createEventTradeSqliteStore(join(dir, eventTradeStorePolicy.fileName))
  opened.push(store)
  return store
}

afterEach(() => {
  for (const store of opened.splice(0)) store.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function revision(recordId: string, version: number, overrides: Partial<EventTradeRevision> = {}): EventTradeRevision {
  return {
    recordId,
    version,
    eventKey: 'US.CORE_PCE.2026-12',
    eventName: '美国 · 11 月核心 PCE 年率',
    eventSourceType: 'scheduled',
    instrument: 'btc',
    instrumentKind: 'crypto-spot',
    action: 'buy',
    allocation: 'less',
    horizon: '60m',
    stop: [{ kind: 'price', instrument: 'btc', comparator: 'below', levelRef: '24h-low' }],
    directionProbability: 61,
    directionProbabilityBasis: '盘口与近期读数',
    confidence: 'medium',
    confidenceBasis: '证据齐',
    basis: '依据',
    evidenceRefIds: ['ev-1'],
    why: '因为',
    priceBasis: priceBasisFor('btc')!,
    entry: { price: 90000, at: '2026-12-24T01:00:00.000Z', observedAt: '2026-12-24T01:00:00.000Z', resolution: '5m' },
    expiryDueAt: '2026-12-24T03:00:00.000Z',
    publishedAt: '2026-12-24T01:00:00.000Z',
    dataCutoff: '2026-12-24T00:55:00.000Z',
    runId: 'run-1',
    snapshot: { id: 'snap-1', sha256: 'a'.repeat(64) },
    marketImplied: { state: 'none' },
    ...overrides
  }
}

function review(recordId: string, version: number, overrides: Partial<EventTradeReviewRecord> = {}): EventTradeReviewRecord {
  return {
    recordId,
    version,
    attempt: 1,
    exitPrice: 90900,
    exitObservedAt: '2026-12-24T03:00:00.000Z',
    returnPercent: 1,
    outcome: 'hit',
    computedAt: '2026-12-24T03:05:00.000Z',
    ...overrides
  }
}

describe('event-trade SQLite store', () => {
  it('revision append-only 且幂等：同键重复写返回 existing 不改内容', () => {
    const store = open()
    expect(store.appendRevision(revision('zodiac-dragon:e1:btc', 1))).toBe('inserted')
    expect(store.appendRevision(revision('zodiac-dragon:e1:btc', 1, { basis: '改了' }))).toBe('existing')
    const rows = store.readRevisions()
    expect(rows).toHaveLength(1)
    expect(rows?.[0]?.basis).toBe('依据')
    expect(store.appendRevision(revision('zodiac-dragon:e1:btc', 2, { basis: 'v2 依据' }))).toBe('inserted')
    expect(store.readRevisions()).toHaveLength(2)
  })

  it('review 同 (recordId, version, attempt) 幂等；非法形状写入返回 unavailable', () => {
    const store = open()
    expect(store.appendReview(review('zodiac-dragon:e1:btc', 1))).toBe('inserted')
    expect(store.appendReview(review('zodiac-dragon:e1:btc', 1, { outcome: 'miss' }))).toBe('existing')
    expect(store.readReviews()?.[0]?.outcome).toBe('hit')
    expect(store.appendReview(review('zodiac-dragon:e1:btc', 1, { attempt: 2, outcome: 'unreviewed', missingReason: 'no-bar-at-or-before' }))).toBe('inserted')
    expect(store.appendRevision(revision('', 1))).toBe('unavailable')
    expect(store.appendRevision(revision('zodiac-dragon:e1:btc', 1, { expiryDueAt: 'not-a-time' }))).toBe('unavailable')
    expect(store.appendRevision(revision('zodiac-dragon:e1:btc', 1, { directionProbability: 120 }))).toBe('unavailable')
  })

  it('关库后读回 undefined（读不到 ≠ 空），不抛', () => {
    const store = open()
    store.close()
    expect(store.readRevisions()).toBeUndefined()
    expect(store.readReviews()).toBeUndefined()
  })

  it('v2 事件工作按 eventKey 幂等 upsert；v1 旧库原地迁移不丢旧 revision（不删表）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mi-event-trade-'))
    dirs.push(dir)
    const file = join(dir, eventTradeStorePolicy.fileName)
    // 手工造 v1 库：只有 revisions / reviews，user_version = 1
    const legacy = openSqliteDatabase(file)
    legacy.exec(`
      create table event_trade_revisions (
        record_id text not null, version integer not null, published_at text not null,
        expiry_due_at text not null, payload_json text not null, primary key (record_id, version)
      );
      create table event_trade_reviews (
        record_id text not null, version integer not null, attempt integer not null,
        outcome text not null, computed_at text not null, payload_json text not null,
        primary key (record_id, version, attempt)
      );
    `)
    legacy.prepare('insert into event_trade_revisions (record_id, version, published_at, expiry_due_at, payload_json) values (?, ?, ?, ?, ?)')
      .run('zodiac-dragon:e1:btc', 1, '2026-12-24T01:00:00.000Z', '2026-12-24T03:00:00.000Z', JSON.stringify(revision('zodiac-dragon:e1:btc', 1)))
    legacy.exec('pragma user_version = 1;')
    legacy.close()

    const migrated = createEventTradeSqliteStore(file)
    opened.push(migrated)
    expect(migrated.readRevisions()).toHaveLength(1)
    const work = {
      eventKey: 'monkey:story:nvda-ceo', handoffId: 'h-1', kind: 'event' as const, status: 'triggered' as const,
      title: '英伟达 · CEO 黄仁勋复职', type: 'personnel' as const, confirmation: 'official' as const,
      confirmedAt: '2026-12-24T00:58:00.000Z', firstSeenAt: '2026-12-24T00:50:00.000Z',
      dataCutoff: '2026-12-24T00:57:00.000Z', updatedAt: '2026-12-24T01:00:00.000Z',
      affectedSymbols: ['NVDA'], eligibleInstruments: ['NVDA' as const], outOfPool: []
    }
    expect(migrated.upsertEventWork(work)).toBe('inserted')
    expect(migrated.upsertEventWork({ ...work, updatedAt: '2026-12-24T01:05:00.000Z' })).toBe('inserted')
    expect(migrated.listEventWorks()).toHaveLength(1)
    expect(migrated.getEventWork('monkey:story:nvda-ceo')?.updatedAt).toBe('2026-12-24T01:05:00.000Z')
  })

  it('v3 旧库原地迁移到 v4：旧事件工作 / 相位记录 / 判断保留；新别名表与执行不了表可用且幂等', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mi-event-trade-'))
    dirs.push(dir)
    const file = join(dir, eventTradeStorePolicy.fileName)
    const legacy = openSqliteDatabase(file)
    legacy.exec(`
      create table event_trade_revisions (
        record_id text not null, version integer not null, published_at text not null,
        expiry_due_at text not null, payload_json text not null, primary key (record_id, version)
      );
      create table event_trade_reviews (
        record_id text not null, version integer not null, attempt integer not null,
        outcome text not null, computed_at text not null, payload_json text not null,
        primary key (record_id, version, attempt)
      );
      create table event_trade_event_works (
        event_key text not null primary key, handoff_id text not null, kind text not null,
        status text not null, updated_at text not null, payload_json text not null
      );
      create table event_trade_phase_runs (
        event_key text not null, phase text not null, requested_at text not null,
        status text not null, event_name text not null, detail text, primary key (event_key, phase)
      );
    `)
    legacy.prepare('insert into event_trade_revisions (record_id, version, published_at, expiry_due_at, payload_json) values (?, ?, ?, ?, ?)')
      .run('zodiac-dragon:e1:btc', 1, '2026-12-24T01:00:00.000Z', '2026-12-24T03:00:00.000Z', JSON.stringify(revision('zodiac-dragon:e1:btc', 1)))
    legacy.prepare('insert into event_trade_event_works (event_key, handoff_id, kind, status, updated_at, payload_json) values (?, ?, ?, ?, ?, ?)')
      .run('monkey:h-1', 'h-1', 'event', 'triggered', '2026-12-24T01:00:00.000Z', JSON.stringify({
        eventKey: 'monkey:h-1', handoffId: 'h-1', kind: 'event', status: 'triggered', title: '旧事件',
        confirmation: 'official', confirmedAt: '2026-12-24T00:58:00.000Z', firstSeenAt: '2026-12-24T00:50:00.000Z',
        dataCutoff: '2026-12-24T00:57:00.000Z', updatedAt: '2026-12-24T01:00:00.000Z',
        affectedSymbols: ['NVDA'], eligibleInstruments: ['NVDA'], outOfPool: [], triggeredAt: '2026-12-24T01:00:00.000Z'
      }))
    legacy.prepare('insert into event_trade_phase_runs (event_key, phase, requested_at, status, event_name, detail) values (?, ?, ?, ?, ?, ?)')
      .run('monkey:h-1', 'conclusion', '2026-12-24T01:00:01.000Z', 'requested', '旧事件', null)
    legacy.exec('pragma user_version = 3;')
    legacy.close()

    const migrated = createEventTradeSqliteStore(file)
    opened.push(migrated)
    expect(migrated.readRevisions()).toHaveLength(1)
    expect(migrated.listEventWorks()).toHaveLength(1)
    expect(migrated.listPhaseRuns()).toHaveLength(1)

    const alias = {
      aliasKey: 'monkey:h-1', canonicalEventKey: 'bull:US.CORE_PCE.2026-11', handoffId: 'h-1',
      releaseKey: 'US.CORE_PCE.2026-11', createdAt: '2026-12-24T01:00:00.000Z', source: 'intelligence-handoff' as const
    }
    expect(migrated.upsertEventKeyAlias(alias)).toBe('inserted')
    expect(migrated.upsertEventKeyAlias({ ...alias, canonicalEventKey: 'bull:US.CPI.2026-11' })).toBe('existing')
    expect(migrated.getEventKeyAlias('monkey:h-1')?.canonicalEventKey).toBe('bull:US.CORE_PCE.2026-11')
    expect(migrated.listEventKeyAliases()).toHaveLength(1)

    const block = {
      blockId: 'event-trade-block:zodiac-dragon:bull:US.CORE_PCE.2026-11:btc:conclusion:run-1',
      eventKey: 'bull:US.CORE_PCE.2026-11', recordId: 'zodiac-dragon:bull:US.CORE_PCE.2026-11:btc',
      instrument: 'btc' as const, phase: 'conclusion' as const, attemptKey: 'run-1', plannedVersion: 1,
      verdict: 'act' as const, judgedAt: '2026-12-24T01:00:00.000Z', publishedAt: '2026-12-24T01:00:00.000Z',
      dataCutoff: '2026-12-24T00:59:00.000Z', runId: 'run-1', snapshot: { id: 'snap-1', sha256: 'a'.repeat(64) },
      plannedCall: {
        action: 'buy' as const, allocation: 'less' as const, horizon: '60m' as const,
        stop: [{ kind: 'price' as const, instrument: 'btc' as const, comparator: 'below' as const, levelRef: '24h-low' as const }],
        directionProbability: 61, directionProbabilityBasis: '依据', confidence: 'medium' as const,
        confidenceBasis: '依据', basis: '依据', evidenceRefIds: ['ev-1']
      },
      reasons: ['price-missing' as const], priceReason: 'no-bar-at-or-before' as const,
      createdAt: '2026-12-24T01:00:00.000Z'
    }
    expect(migrated.appendExecutionBlock(block)).toBe('inserted')
    expect(migrated.appendExecutionBlock(block)).toBe('existing')
    expect(migrated.readExecutionBlocks()).toHaveLength(1)
    // 原因必须来自闭集
    expect(migrated.appendExecutionBlock({ ...block, attemptKey: 'run-2', reasons: ['whatever' as never] })).toBe('unavailable')
  })
})

describe('event-trade 预案（最新版覆盖）', () => {
  const plan = (label: string) => ({
    schemaVersion: 1 as const,
    kind: 'plan' as const,
    branches: [
      { id: 'hike-25', match: 'hike-25', label, condition: '≥25bp', tone: 'high' as const, primary: true, base: false, probability: 70, calls: [] },
      { id: 'hold', match: 'hold', label: '维持', condition: '不变', tone: 'mid' as const, primary: false, base: false, probability: 30, calls: [] }
    ]
  })
  const draft = (overrides: Record<string, unknown> = {}) => ({
    eventKey: 'bull:us-fomc-decision|2027-01-27',
    eventName: '美联储议息会议',
    plan: plan('加息 25bp'),
    generatedAt: '2026-12-25T07:00:00.000Z',
    runId: 'run-1',
    snapshot: { id: 'snap-1', sha256: 'a'.repeat(64) },
    ...overrides
  }) as never
  it('保存预案：同一 eventKey 覆盖为最新版、version 递增；形状不合不入库；读取区分没有/拿不到', () => {
    const store = open()
    expect(store.readEventTradePlans()).toEqual([])
    expect(store.getEventTradePlan('bull:us-fomc-decision|2027-01-27')).toBeUndefined()
    const first = store.saveEventTradePlan(draft())
    expect(first).toMatchObject({ version: 1, eventName: '美联储议息会议', runId: 'run-1' })
    const invalid = store.saveEventTradePlan(draft({ plan: { schemaVersion: 1, kind: 'plan', branches: [{ id: 'x', match: 'x' }] } }))
    expect(invalid).toBeUndefined()
    expect(store.getEventTradePlan('bull:us-fomc-decision|2027-01-27')?.version).toBe(1)
    const second = store.saveEventTradePlan(draft({
      plan: plan('加息 50bp'), generatedAt: '2026-12-25T08:00:00.000Z', runId: 'run-2'
    }))
    expect(second).toMatchObject({ version: 2, runId: 'run-2' })
    expect(store.readEventTradePlans()).toHaveLength(1)
    expect(store.getEventTradePlan('bull:us-fomc-decision|2027-01-27')?.plan.branches[0]?.label).toBe('加息 50bp')
    store.close()
    expect(store.readEventTradePlans()).toBeUndefined()
  })

  it('v4 旧库原地迁移到 v5：旧数据保留，新增预案表', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mi-event-trade-'))
    dirs.push(dir)
    const file = join(dir, eventTradeStorePolicy.fileName)
    const legacy = openSqliteDatabase(file)
    legacy.exec(`
      create table event_trade_revisions (
        record_id text not null, version integer not null, published_at text not null,
        expiry_due_at text not null, payload_json text not null, primary key (record_id, version)
      );
      create table event_trade_reviews (
        record_id text not null, version integer not null, attempt integer not null,
        outcome text not null, computed_at text not null, payload_json text not null,
        primary key (record_id, version, attempt)
      );
      create table event_trade_event_works (
        event_key text not null primary key, handoff_id text not null, kind text not null,
        status text not null, updated_at text not null, payload_json text not null
      );
      create table event_trade_phase_runs (
        event_key text not null, phase text not null, requested_at text not null,
        status text not null, event_name text not null, detail text, primary key (event_key, phase)
      );
    `)
    legacy.prepare('insert into event_trade_revisions (record_id, version, published_at, expiry_due_at, payload_json) values (?, ?, ?, ?, ?)')
      .run('zodiac-dragon:e1:btc', 1, '2026-12-24T01:00:00.000Z', '2026-12-24T03:00:00.000Z', JSON.stringify(revision('zodiac-dragon:e1:btc', 1)))
    legacy.prepare('insert into event_trade_phase_runs (event_key, phase, requested_at, status, event_name, detail) values (?, ?, ?, ?, ?, ?)')
      .run('bull:us-fomc-decision|2027-01-27', 'plan', '2026-12-24T01:00:00.000Z', 'requested', '美联储议息会议', null)
    legacy.exec(`create table event_trade_event_key_aliases (
      alias_key text not null primary key, canonical_event_key text not null, handoff_id text not null,
      release_key text not null, created_at text not null, source text not null
    );`)
    legacy.exec(`create table event_trade_execution_blocks (
      record_id text not null, phase text not null, attempt_key text not null, block_id text not null,
      created_at text not null, payload_json text not null, primary key (record_id, phase, attempt_key)
    );`)
    legacy.exec('pragma user_version = 4;')
    legacy.close()

    const migrated = createEventTradeSqliteStore(file)
    opened.push(migrated)
    expect(migrated.readRevisions()).toHaveLength(1)
    expect(migrated.getPhaseRun('bull:us-fomc-decision|2027-01-27', 'plan')?.eventName).toBe('美联储议息会议')
    expect(migrated.readEventTradePlans()).toEqual([])
    expect(migrated.saveEventTradePlan(draft())).toMatchObject({ version: 1 })
  })
})

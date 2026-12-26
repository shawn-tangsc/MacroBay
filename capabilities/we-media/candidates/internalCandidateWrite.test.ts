import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { submitInternalCandidate } from './internalCandidateWrite'

const NOW = 40_000_000_000

function seeded() {
  const database = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(database, () => NOW)
  setCandidateToolPort(createCandidateToolPort(store))
  return { database, store }
}

function rowOf(database: DatabaseSync, id: string): Record<string, unknown> {
  return database.prepare('select * from we_media_candidate where id = ?').get(id) as Record<string, unknown>
}

afterEach(() => {
  setCandidateToolPort(undefined)
})

describe('§9.45.2 内部候选写口', () => {
  it('固定为内部分析候选：contentKind=text/sourceKind=analysis/providerKind=agent、idempotencyKey=sourceRef、只进 pending_gate', () => {
    const { database, store } = seeded()
    const result = submitInternalCandidate({
      pool: 'view',
      text: '辰龙观点卡正文：实际利率 2.86%，管到下次 FOMC。',
      sourceRef: 'analysis-run:mi-ar-1',
      sourceLabel: '辰龙 · 宏观研究所',
      providerId: 'zodiac-dragon',
      ...({ contentKind: 'link', sourceKind: 'news', providerKind: 'user', idempotencyKey: 'other-key' } as Record<string, unknown>)
    } as never)
    expect(result).toMatchObject({ ok: true, idempotent: false, candidate: { status: 'pending_gate' } })
    if (!result.ok) throw new Error('expected ok')
    expect(rowOf(database, result.candidate.id)).toMatchObject({
      pool: 'view',
      content_kind: 'text',
      source_kind: 'analysis',
      source_ref: 'analysis-run:mi-ar-1',
      source_label: '辰龙 · 宏观研究所',
      provider_kind: 'agent',
      provider_id: 'zodiac-dragon',
      provider_label: '辰龙 · 宏观研究所',
      idempotency_key: 'analysis-run:mi-ar-1',
      status: 'pending_gate'
    })
    expect(store.candidateDetail(result.candidate.id)?.status).toBe('pending_gate')
  })

  it('同一 sourceRef 幂等返回原候选，不重复入池、不重复叫醒', () => {
    const { database } = seeded()
    const input = {
      pool: 'view' as const,
      text: '观点卡正文',
      sourceRef: 'calendar-interpretation:evt-1:cpi:zh-CN',
      sourceLabel: '丑牛 · 事件监听台',
      providerId: 'zodiac-ox',
      providerLabel: '丑牛 · 事件监听台'
    }
    const first = submitInternalCandidate(input)
    const second = submitInternalCandidate(input)
    expect(first.ok).toBe(true)
    expect(second).toMatchObject({ ok: true, idempotent: true })
    if (!first.ok || !second.ok) throw new Error('expected ok')
    expect(second.candidate.id).toBe(first.candidate.id)
    expect(Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)).toBe(1)
  })

  it('拒绝申猴 providerId、缺 sourceLabel/sourceRef、非文本空正文；不落库', () => {
    const { database } = seeded()
    const base = {
      pool: 'material' as const,
      text: '发布前播报素材：机构预期 3.2%，官网链接可核。',
      sourceRef: 'calendar-broadcast:evt-1:2026-12-26T13:30:00.000Z',
      sourceLabel: '丑牛 · 事件监听台',
      providerId: 'zodiac-ox'
    }
    expect(submitInternalCandidate({ ...base, providerId: 'zodiac-monkey' })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'providerId' })
    expect(submitInternalCandidate({ ...base, providerId: 'zodiac-monkey-news-a' })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'providerId' })
    expect(submitInternalCandidate({ ...base, sourceLabel: '   ' })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'sourceLabel' })
    expect(submitInternalCandidate({ ...base, sourceRef: '' })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'sourceRef' })
    expect(submitInternalCandidate({ ...base, text: '   ' })).toMatchObject({ ok: false, reason: 'invalid-shape', detail: 'text' })
    expect(Number((database.prepare('select count(*) as n from we_media_candidate').get() as { n: number }).n)).toBe(0)
  })

  it('素材池播报也走同一内部写口（pool=material），providerLabel 可缺省为署名', () => {
    const { database } = seeded()
    const result = submitInternalCandidate({
      pool: 'material',
      text: '美国 11 月 CPI：机构预期 3.2%，官网链接可核。',
      sourceRef: 'calendar-broadcast:evt-2:2026-12-26T13:30:00.000Z',
      sourceLabel: '丑牛 · 事件监听台',
      providerId: 'zodiac-ox'
    })
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected ok')
    expect(rowOf(database, result.candidate.id)).toMatchObject({
      pool: 'material', content_kind: 'text', source_kind: 'analysis', provider_kind: 'agent',
      provider_id: 'zodiac-ox', provider_label: '丑牛 · 事件监听台',
      idempotency_key: 'calendar-broadcast:evt-2:2026-12-26T13:30:00.000Z', status: 'pending_gate'
    })
  })

  it('未接线返回 candidates-not-wired', () => {
    setCandidateToolPort(undefined)
    expect(submitInternalCandidate({
      pool: 'view', text: '观点', sourceRef: 'analysis-run:mi-ar-x', sourceLabel: '辰龙 · 宏观研究所', providerId: 'zodiac-dragon'
    })).toEqual({ ok: false, reason: 'candidates-not-wired' })
  })
})

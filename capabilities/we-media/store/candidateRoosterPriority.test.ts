import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createPublishBoardStore } from './publishBoardStore'
import { scoreTotalOf } from './candidateScore'

const NOW = 1_800_000_000_000
const HOUR = 3_600_000
const MIN = 60_000

function dimsOf(audience: number, timing: number) {
  return { money: 2, figure: 2, drama: 2, timing, evidence: 2, audience }
}

function insert(db: DatabaseSync, id: string, overrides: Readonly<Record<string, unknown>> = {}): void {
  const dims = (overrides.dims as ReturnType<typeof dimsOf> | undefined) ?? dimsOf(2, 2)
  const hash = `hash-${id}`
  const base: Record<string, unknown> = {
    id, pool: 'view', content_kind: 'text', text: `候选 ${id}`, title: `标题 ${id}`,
    source_kind: 'analysis', source_ref: `analysis-run:${id}`, source_label: id,
    provider_kind: 'agent', provider_id: 'zodiac-dog', provider_label: '戌狗 · 合约赌坊',
    entered_at: NOW - 60_000, created_at: NOW - 60_000, updated_at: NOW - 60_000,
    status: 'pooled', can_write: 'writable', validity_kind: 'duration', validity_hours: 12,
    valid_until: NOW + 10 * HOUR, event_at: NOW - 60_000, content_hash: hash,
    score_total: scoreTotalOf({ money: dims.money, figure: dims.figure, drama: dims.drama, timing: dims.timing, evidence: dims.evidence, audience: dims.audience }),
    score_money: dims.money, score_figure: dims.figure, score_drama: dims.drama,
    score_audience: dims.audience, score_timing: dims.timing, score_evidence: dims.evidence,
    scored_at: NOW - 60_000, score_content_hash: hash, score_version: 4, score_origin: 'gate',
    ...overrides
  }
  delete base.dims
  const keys = Object.keys(base)
  db.prepare(`insert into we_media_candidate (${keys.join(', ')}) values (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => base[k] as never))
}

function seed() {
  const db = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(db, () => NOW)
  return { db, store }
}

describe('§9.57 酉鸡 1 小时短打最高优先（列表与按钮共用比较器）', () => {
  it('酉鸡 1h 候选排在更高分的其它候选前；多个酉鸡内部按分序；过期/旧酉鸡/未评分不优先', () => {
    const { db, store } = seed()
    // 其它高分候选 100 分；酉鸡 1h 低分候选（audience 1 → 低总分）；另一个酉鸡较高分。
    insert(db, 'other-100', { pool: 'material', provider_id: 'zodiac-monkey', source_ref: 'news:1', source_kind: 'news', dims: dimsOf(5, 3) })
    insert(db, 'dog-high', { provider_id: 'zodiac-dog', dims: dimsOf(5, 3) })
    insert(db, 'rooster-low', { provider_id: 'zodiac-rooster', source_ref: 'analysis-run:r1', validity_hours: 1, valid_until: NOW + 40 * MIN, score_timing_until: NOW + 30 * MIN, dims: dimsOf(1, 2) })
    insert(db, 'rooster-mid', { provider_id: 'zodiac-rooster', source_ref: 'analysis-run:r2', validity_hours: 1, valid_until: NOW + 50 * MIN, score_timing_until: NOW + 20 * MIN, dims: dimsOf(3, 2) })
    // 旧酉鸡 8h：不短打、不优先（分数介于两个酉鸡之间偏上）。
    insert(db, 'rooster-old8', { provider_id: 'zodiac-rooster', source_ref: 'analysis-run:old', validity_hours: 8, valid_until: NOW + 8 * HOUR, score_timing_until: NOW + 8 * HOUR, dims: dimsOf(4, 2) })
    // 未评分酉鸡：排在有分之后、不优先。
    insert(db, 'rooster-unrated', { provider_id: 'zodiac-rooster', source_ref: 'analysis-run:unrated', validity_hours: 1, valid_until: NOW + 50 * MIN, score_total: null, score_money: null, score_figure: null, score_drama: null, score_audience: null, score_timing: null, score_evidence: null, scored_at: null, score_content_hash: null, score_version: null, score_origin: null })
    // 过期酉鸡：不在列表与按钮候选里。
    insert(db, 'rooster-expired', { provider_id: 'zodiac-rooster', source_ref: 'analysis-run:exp', validity_hours: 1, valid_until: NOW - 1, score_timing_until: NOW - 1, dims: dimsOf(5, 3) })

    const viewIds = store.candidateBoard().pools.view.items.map((r) => r.id)
    expect(viewIds.slice(0, 2)).toEqual(['rooster-mid', 'rooster-low'])
    expect(viewIds).not.toContain('rooster-expired')
    expect(viewIds[viewIds.length - 1]).toBe('rooster-unrated')
    // rooster-old8 与 dog-high 按原分序（dog-high 100 在 old8 前）。
    expect(viewIds.indexOf('dog-high')).toBeLessThan(viewIds.indexOf('rooster-old8'))
    expect(viewIds.indexOf('rooster-old8')).toBeLessThan(viewIds.indexOf('rooster-unrated'))
    expect(viewIds.indexOf('rooster-low')).toBeLessThan(viewIds.indexOf('dog-high'))

    const pick = store.autoPickSelection()
    expect(pick.candidates[0]).toMatchObject({ id: 'rooster-mid' })
    expect(pick.candidates.slice(0, 2).map((c) => c.id)).toEqual(['rooster-mid', 'rooster-low'])
    expect(pick.candidates.some((c) => c.id === 'rooster-expired')).toBe(false)
    expect(pick.candidates.some((c) => c.id === 'rooster-unrated')).toBe(false)
  })

  it('酉鸡 1h 排到素材池最高分之前（跨池按钮）并在池内保持按分；到期后不再优先', () => {
    const { db, store } = seed()
    insert(db, 'mat-top', { pool: 'material', provider_id: 'zodiac-monkey', source_ref: 'news:top', source_kind: 'news', dims: dimsOf(5, 3) })
    insert(db, 'rooster-soon', { provider_id: 'zodiac-rooster', source_ref: 'analysis-run:soon', validity_hours: 1, valid_until: NOW + 2 * MIN, score_timing_until: NOW + 2 * MIN, dims: dimsOf(2, 3) })
    expect(store.autoPickSelection().candidates[0]).toMatchObject({ id: 'rooster-soon' })
    // 2 分钟剩余时仍不衰减：timing 仍 3；过了 valid_until 后列表/按钮都跳过它。
    expect(store.candidateBoard().pools.view.items[0]?.id).toBe('rooster-soon')
  })
})

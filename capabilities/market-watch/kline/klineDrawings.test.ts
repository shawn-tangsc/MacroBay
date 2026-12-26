import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  USER_DRAWING_KINDS,
  chartDrawingsStoragePolicy,
  createChartDrawingsStore
} from '@capabilities/market-watch'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

const dirs: string[] = []
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function fileAt(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mw-kline-drawings-'))
  dirs.push(dir)
  return join(dir, chartDrawingsStoragePolicy.fileName)
}

describe('用户画线库：独立 SQLite、schemaVersion、CRUD 与持久化', () => {
  it('save 生成 id/origin/timestamps，list 读出，重开还在；同 id 更新保留 createdAt', () => {
    const file = fileAt()
    const store = createChartDrawingsStore(file)
    expect(store.schemaVersion()).toBe(chartDrawingsStoragePolicy.schemaVersion)
    const saved = store.save({
      symbol: 'BTCUSDT', kind: 'horizontal', anchors: [{ timeMs: 1000, price: '50123.45' }]
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    expect(saved.drawing).toMatchObject({
      id: expect.any(String), origin: 'user', symbol: 'BTCUSDT', kind: 'horizontal',
      anchors: [{ timeMs: 1000, price: '50123.45' }]
    })
    expect(saved.drawing.createdAtMs).toBeGreaterThan(0)
    expect(saved.drawing.updatedAtMs).toBe(saved.drawing.createdAtMs)
    const originalId = saved.drawing.id
    const originalCreatedAt = saved.drawing.createdAtMs

    const updated = store.save({
      id: originalId, symbol: 'BTCUSDT', kind: 'trend-line',
      anchors: [{ timeMs: 1000, price: '50123.45' }, { timeMs: 2000, price: '51000' }]
    })
    expect(updated.ok).toBe(true)
    if (!updated.ok) return
    expect(updated.drawing.id).toBe(originalId)
    expect(updated.drawing.createdAtMs).toBe(originalCreatedAt)
    expect(updated.drawing.kind).toBe('trend-line')
    store.close()

    const reopened = createChartDrawingsStore(file)
    const list = reopened.list()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      id: originalId, origin: 'user', kind: 'trend-line',
      anchors: [{ timeMs: 1000, price: '50123.45' }, { timeMs: 2000, price: '51000' }]
    })
    expect(reopened.schemaVersion()).toBe(1)
    reopened.close()
  })

  it('delete 只删用户线且对不存在 id 返回 deleted=false', () => {
    const file = fileAt()
    const store = createChartDrawingsStore(file)
    const saved = store.save({
      symbol: 'ETHUSDT', kind: 'trend-line',
      anchors: [{ timeMs: 1, price: '3000' }, { timeMs: 2, price: '3100' }]
    })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    expect(store.delete(saved.drawing.id)).toEqual({ ok: true, deleted: true })
    expect(store.list()).toEqual([])
    expect(store.delete('not-there')).toEqual({ ok: true, deleted: false })
    store.close()
  })

  it('拒绝 AI 来源、未知品种/类型、锚点数量不符、非法价格', () => {
    const store = createChartDrawingsStore(fileAt())
    const badInputs: unknown[] = [
      { origin: 'ai', symbol: 'BTCUSDT', kind: 'horizontal', anchors: [{ timeMs: 1, price: '1' }] },
      { symbol: 'SOLUSDT', kind: 'horizontal', anchors: [{ timeMs: 1, price: '1' }] },
      { symbol: 'BTCUSDT', kind: 'fibonacci', anchors: [{ timeMs: 1, price: '1' }] },
      { symbol: 'BTCUSDT', kind: 'horizontal', anchors: [{ timeMs: 1, price: '1' }, { timeMs: 2, price: '2' }] },
      { symbol: 'BTCUSDT', kind: 'trend-line', anchors: [{ timeMs: 1, price: '1' }] },
      { symbol: 'BTCUSDT', kind: 'horizontal', anchors: [{ timeMs: 1, price: 'abc' }] },
      { symbol: 'BTCUSDT', kind: 'horizontal', anchors: [{ timeMs: 1, price: '0' }] }
    ]
    for (const input of badInputs) {
      expect(store.save(input)).toMatchObject({ ok: false, failureCode: 'invalid-drawing' })
    }
    expect(store.list()).toEqual([])
    store.close()
  })

  it('插件画线 kind 按锚点数映射：fib-retracement 2 点、parallel-channel 3 点、旧 horizontal 1 点仍可存可读', () => {
    const store = createChartDrawingsStore(fileAt())
    expect(USER_DRAWING_KINDS).toMatchObject({
      'horizontal': 1, 'horizontal-line': 1, 'horizontal-ray': 1, 'vertical-line': 1, 'cross-line': 1,
      'trend-line': 2, 'ray': 2, 'extended-line': 2, 'arrow': 2, 'rectangle': 2, 'circle': 2,
      'fib-retracement': 2, 'price-range': 2, 'date-range': 2, 'date-and-price-range': 2,
      'parallel-channel': 3, 'triangle': 3, 'pitchfork': 3
    })
    const one = { timeMs: 1000, price: '50000' }
    const two = [{ timeMs: 1000, price: '50000' }, { timeMs: 2000, price: '51000' }]
    const three = [
      { timeMs: 1000, price: '50000' },
      { timeMs: 2000, price: '51000' },
      { timeMs: 3000, price: '52000' }
    ]
    const cases: { kind: keyof typeof USER_DRAWING_KINDS; anchors: unknown[] }[] = [
      { kind: 'horizontal', anchors: [one] },
      { kind: 'horizontal-ray', anchors: [one] },
      { kind: 'cross-line', anchors: [one] },
      { kind: 'fib-retracement', anchors: two },
      { kind: 'date-and-price-range', anchors: two },
      { kind: 'parallel-channel', anchors: three },
      { kind: 'triangle', anchors: three },
      { kind: 'pitchfork', anchors: three }
    ]
    for (const item of cases) {
      const saved = store.save({ symbol: 'BTCUSDT', kind: item.kind, anchors: item.anchors })
      expect(saved.ok, item.kind).toBe(true)
      if (!saved.ok) continue
      expect(saved.drawing).toMatchObject({ kind: item.kind, anchors: item.anchors })
    }
    // 锚点数不对仍拒绝：2 点工具只给 1 点、3 点工具只给 2 点、旧 horizontal 给 2 点
    expect(store.save({ symbol: 'BTCUSDT', kind: 'fib-retracement', anchors: [one] }))
      .toMatchObject({ ok: false, failureCode: 'invalid-drawing' })
    expect(store.save({ symbol: 'BTCUSDT', kind: 'parallel-channel', anchors: two }))
      .toMatchObject({ ok: false, failureCode: 'invalid-drawing' })
    expect(store.save({ symbol: 'BTCUSDT', kind: 'horizontal', anchors: two }))
      .toMatchObject({ ok: false, failureCode: 'invalid-drawing' })
    expect(store.save({ origin: 'ai', symbol: 'BTCUSDT', kind: 'parallel-channel', anchors: three }))
      .toMatchObject({ ok: false, failureCode: 'invalid-drawing' })
    expect(store.list()).toHaveLength(cases.length)
    store.close()
  })

  it('旧表 kind CHECK 迁移不 bump user_version，保留旧行并允许新 kind', () => {
    const file = fileAt()
    const db = openSqliteDatabase(file)
    db.exec(`create table chart_user_drawings (
      id text primary key,
      origin text not null check(origin = 'user'),
      symbol text not null,
      kind text not null check(kind in ('horizontal','trend-line')),
      anchors_json text not null,
      created_at_ms integer not null,
      updated_at_ms integer not null)`)
    db.exec(`insert into chart_user_drawings
      (id, origin, symbol, kind, anchors_json, created_at_ms, updated_at_ms)
      values('old-1', 'user', 'BTCUSDT', 'horizontal',
      '[{"timeMs":1,"price":"50000"}]', 1, 1)`)
    db.exec('pragma user_version = 1')
    db.close()

    const store = createChartDrawingsStore(file)
    expect(store.schemaVersion()).toBe(1)
    expect(store.list()).toHaveLength(1)
    expect(store.list()[0]).toMatchObject({ id: 'old-1', kind: 'horizontal' })
    const saved = store.save({
      symbol: 'BTCUSDT', kind: 'parallel-channel',
      anchors: [{ timeMs: 1, price: '1' }, { timeMs: 2, price: '2' }, { timeMs: 3, price: '3' }]
    })
    expect(saved.ok).toBe(true)
    expect(store.schemaVersion()).toBe(1)
    expect(store.list()).toHaveLength(2)
    store.close()
  })

  it('70 种纯点位几何画线 kind 加旧 horizontal 别名都允许；1/2/3/4/7 点与错锚点数各自验收', () => {
    const store = createChartDrawingsStore(fileAt())
    expect(Object.keys(USER_DRAWING_KINDS)).toHaveLength(71)
    const anchors = (count: number) => Array.from({ length: count }, (_, index) => ({
      timeMs: 1000 + index,
      price: String(50000 + index)
    }))
    const cases: readonly [keyof typeof USER_DRAWING_KINDS, number][] = [
      ['long-position', 1],
      ['gann-fan', 2],
      ['ellipse', 3],
      ['abcd-pattern', 4],
      ['head-and-shoulders', 7]
    ]
    for (const [kind, count] of cases) {
      expect(USER_DRAWING_KINDS[kind]).toBe(count)
      const saved = store.save({ symbol: 'BTCUSDT', kind, anchors: anchors(count) })
      expect(saved.ok, kind).toBe(true)
      if (saved.ok) expect(saved.drawing).toMatchObject({ kind, anchors: anchors(count) })
      expect(store.save({ symbol: 'BTCUSDT', kind, anchors: anchors(count + 1) }), kind)
        .toMatchObject({ ok: false, failureCode: 'invalid-drawing' })
      if (count > 1) {
        expect(store.save({ symbol: 'BTCUSDT', kind, anchors: anchors(count - 1) }), kind)
          .toMatchObject({ ok: false, failureCode: 'invalid-drawing' })
      }
    }
    // 1/2/3/4/5/6/7 点的具体边界
    expect(USER_DRAWING_KINDS).toMatchObject({
      'long-position': 1, 'anchored-vwap': 1, 'gann-fan': 2, 'elliott-impulse': 6,
      'ellipse': 3, 'elliott-correction': 4, 'xabcd-pattern': 5, 'head-and-shoulders': 7,
      'three-drives-pattern': 7
    })
    // 旧 horizontal 1 点继续可存可读
    const legacy = store.save({ symbol: 'BTCUSDT', kind: 'horizontal', anchors: anchors(1) })
    expect(legacy.ok).toBe(true)
    expect(store.save({ symbol: 'BTCUSDT', kind: 'horizontal', anchors: anchors(2) }))
      .toMatchObject({ ok: false, failureCode: 'invalid-drawing' })
    store.close()
  })
})

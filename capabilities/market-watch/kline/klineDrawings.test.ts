import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  chartDrawingsStoragePolicy,
  createChartDrawingsStore
} from '@capabilities/market-watch'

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
})

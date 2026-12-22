import { describe, expect, it } from 'vitest'

import {
  createSourceRefusalRegistry,
  sourceRefusalRegistryPolicy,
  type RefusalNoteStore
} from '@capabilities/market-watch/browser'

/**
 * 被拒品种清单：两个运行期都写、发通知时读并集。
 *
 * 2026-12-05 现场：通知只写了 DXY，USTEC 被「按源 24 小时一条」的去重静默挡掉——
 * 读者永远不知道套餐也不含 USTEC。清单存在的唯一目的就是让那一条正文列全。
 */
function store(): RefusalNoteStore & { notes: Map<string, string> } {
  const notes = new Map<string, string>()
  return {
    notes,
    readNote: key => notes.get(key),
    note: (key, value) => { notes.set(key, value) }
  }
}

const SOURCE = 'realmarketapi-market'
const DAY = 24 * 60 * 60 * 1_000

describe('sourceRefusalRegistry', () => {
  it('unions the symbols the two runtimes report, so one notification can name them all', () => {
    const note = store()
    const registry = createSourceRefusalRegistry(note)
    // 宏观行情那一轮先报 DXY，跨资产指数那一轮再报 USTEC。
    registry.remember({ sourceId: SOURCE, symbols: ['DXY'], at: '2026-12-07T06:10:00.000Z' })
    const all = registry.remember({ sourceId: SOURCE, symbols: ['USTEC'], at: '2026-12-07T06:11:00.000Z' })
    expect(all).toEqual(['DXY', 'USTEC'])
    // 落盘：换一个实例（模拟重启）读出来还是这两个。
    expect(createSourceRefusalRegistry(note).list({ sourceId: SOURCE, at: '2026-12-07T06:12:00.000Z' }))
      .toEqual(['DXY', 'USTEC'])
  })

  it('keeps the two sources apart', () => {
    const registry = createSourceRefusalRegistry(store())
    registry.remember({ sourceId: 'source-a', symbols: ['DXY'], at: '2026-12-07T06:10:00.000Z' })
    registry.remember({ sourceId: 'source-b', symbols: ['USTEC'], at: '2026-12-07T06:10:00.000Z' })
    expect(registry.list({ sourceId: 'source-a', at: '2026-12-07T06:11:00.000Z' })).toEqual(['DXY'])
    expect(registry.list({ sourceId: 'source-b', at: '2026-12-07T06:11:00.000Z' })).toEqual(['USTEC'])
  })

  it('drops a symbol that has not been refused again for seven days', () => {
    const registry = createSourceRefusalRegistry(store())
    const at = '2026-12-07T06:10:00.000Z'
    registry.remember({ sourceId: SOURCE, symbols: ['DXY'], at })
    // 六天后还在。
    expect(registry.list({ sourceId: SOURCE, at: new Date(Date.parse(at) + 6 * DAY).toISOString() })).toEqual(['DXY'])
    // 七天半后掉出去：一个换套餐前的旧品种不该永远挂在正文里。
    expect(registry.list({ sourceId: SOURCE, at: new Date(Date.parse(at) + 7.5 * DAY).toISOString() })).toEqual([])
  })

  it('caps the list and keeps the newest entries', () => {
    const registry = createSourceRefusalRegistry(store())
    const base = Date.parse('2026-12-07T06:00:00.000Z')
    for (let index = 0; index < sourceRefusalRegistryPolicy.maximumSymbols + 3; index += 1) {
      registry.remember({
        sourceId: SOURCE,
        symbols: [`SYM${String(index).padStart(2, '0')}`],
        at: new Date(base + index * 60_000).toISOString()
      })
    }
    const list = registry.list({ sourceId: SOURCE, at: new Date(base + 20 * 60_000).toISOString() })
    expect(list).toHaveLength(sourceRefusalRegistryPolicy.maximumSymbols)
    // 最新的那个一定在，最旧的那几个被挤掉。
    expect(list).toContain(`SYM${String(sourceRefusalRegistryPolicy.maximumSymbols + 2).padStart(2, '0')}`)
    expect(list).not.toContain('SYM00')
  })

  it('treats a corrupt note as an empty list instead of failing the collection round', () => {
    const note = store()
    note.notes.set(sourceRefusalRegistryPolicy.noteKey, '{not json')
    const registry = createSourceRefusalRegistry(note)
    expect(registry.list({ sourceId: SOURCE, at: '2026-12-07T06:10:00.000Z' })).toEqual([])
    expect(registry.remember({ sourceId: SOURCE, symbols: ['DXY'], at: '2026-12-07T06:10:00.000Z' })).toEqual(['DXY'])
  })
})

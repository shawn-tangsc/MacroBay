import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createNewsMaterialStore, readNewsMaterialsOf } from './newsMaterialStore'

const ITEM = 'item-binance-square-news:398176303996591'
const AT = '2026-12-13T11:00:00.000Z'

describe('news_material：一行一个字段', () => {
  it('listJudgedItems：只列有判读行的条目，judgedAt 取判读行最新 at；按 judgedAt desc, itemId desc 游标翻页', () => {
    const store = createNewsMaterialStore(':memory:')
    store.append([
      { itemId: 'item-a', field: 'fact_text', source: 'scoring', textValue: '评分事实', at: '2026-12-24T01:00:00.000Z' },
      { itemId: 'item-a', field: 'interpretation_fact', source: 'interpretation', textValue: '判读一', at: '2026-12-24T02:00:00.000Z' },
      { itemId: 'item-a', field: 'deep_review_transfer', source: 'interpretation', boolValue: false, at: '2026-12-24T02:05:00.000Z' },
      { itemId: 'item-b', field: 'interpretation_fact', source: 'interpretation', textValue: '判读二', at: '2026-12-24T03:00:00.000Z' },
      { itemId: 'item-c', field: 'fact_text', source: 'scoring', textValue: '只有评分', at: '2026-12-24T04:00:00.000Z' }
    ])
    expect(store.listJudgedItems({ limit: 10 })).toEqual([
      { itemId: 'item-b', judgedAt: '2026-12-24T03:00:00.000Z' },
      { itemId: 'item-a', judgedAt: '2026-12-24T02:05:00.000Z' }
    ])
    expect(store.listJudgedItems({ limit: 10, after: { judgedAt: '2026-12-24T03:00:00.000Z', itemId: 'item-b' } }))
      .toEqual([{ itemId: 'item-a', judgedAt: '2026-12-24T02:05:00.000Z' }])
    expect(store.listJudgedItems({ limit: 1 })).toHaveLength(1)
  })

  it('listJudgedItems：since 只返回判读时刻不早于下限的条目（每日摘要的过去 24h 窗口）', () => {
    const store = createNewsMaterialStore(':memory:')
    store.append([
      { itemId: 'item-old', field: 'interpretation_fact', source: 'interpretation', textValue: '旧', at: '2026-12-24T01:00:00.000Z' },
      { itemId: 'item-edge', field: 'interpretation_fact', source: 'interpretation', textValue: '边', at: '2026-12-24T02:00:00.000Z' },
      { itemId: 'item-new', field: 'interpretation_fact', source: 'interpretation', textValue: '新', at: '2026-12-24T03:00:00.000Z' }
    ])
    expect(store.listJudgedItems({ limit: 10, since: '2026-12-24T02:00:00.000Z' })).toEqual([
      { itemId: 'item-new', judgedAt: '2026-12-24T03:00:00.000Z' },
      { itemId: 'item-edge', judgedAt: '2026-12-24T02:00:00.000Z' }
    ])
    expect(store.listJudgedItems({ limit: 10, since: '2026-12-24T03:00:00.000Z' }).map((row) => row.itemId)).toEqual(['item-new'])
  })

  it('listJudgedItems：同一 judgedAt 按 itemId desc 稳定排序', () => {
    const store = createNewsMaterialStore(':memory:')
    store.append([
      { itemId: 'item-a', field: 'interpretation_fact', source: 'interpretation', textValue: '甲', at: '2026-12-24T02:00:00.000Z' },
      { itemId: 'item-b', field: 'interpretation_fact', source: 'interpretation', textValue: '乙', at: '2026-12-24T02:00:00.000Z' }
    ])
    expect(store.listJudgedItems({ limit: 10 }).map(row => row.itemId)).toEqual(['item-b', 'item-a'])
  })

  it('写入后按字段读回：单值/多值/数字/布尔/敏感度各归位', () => {
    const store = createNewsMaterialStore(':memory:')
    store.append([
      { itemId: ITEM, field: 'title_zh', source: 'scoring', textValue: 'Accretion承认误判Hylo漏洞', at: AT },
      { itemId: ITEM, field: 'event_kind', source: 'scoring', textValue: 'exploit', at: AT },
      { itemId: ITEM, field: 'magnitude', source: 'scoring', numValue: 7, at: AT },
      { itemId: ITEM, field: 'systemic', source: 'scoring', boolValue: false, at: AT },
      { itemId: ITEM, field: 'sensitivity', source: 'scoring', textValue: 'medium', at: AT },
      { itemId: ITEM, field: 'entity', source: 'scoring', textValue: 'Hylo', at: AT },
      { itemId: ITEM, field: 'entity', source: 'scoring', textValue: 'Accretion', at: AT },
      { itemId: ITEM, field: 'audience', source: 'scoring', textValue: 'Solana 生态存款人', at: AT }
    ])

    const materials = readNewsMaterialsOf(store, ITEM)
    expect(materials?.text.title_zh).toBe('Accretion承认误判Hylo漏洞')
    expect(materials?.text.event_kind).toBe('exploit')
    expect(materials?.numbers.magnitude).toBe(7)
    expect(materials?.booleans.systemic).toBe(false)
    expect(materials?.sensitivity).toBe('medium')
    // 多值字段是数组，不是拼接串。
    expect(materials?.lists.entity).toEqual(['Hylo', 'Accretion'])
    expect(materials?.text.audience).toBe('Solana 生态存款人')
    expect(materials?.failed).toEqual([])
  })

  it('失败那一问只落失败行：三个值全空、unit=failed:<码>，不混进值里', () => {
    const store = createNewsMaterialStore(':memory:')
    store.append([
      { itemId: ITEM, field: 'fact_text', source: 'scoring', unit: 'failed:model-invalid-output', at: AT },
      { itemId: ITEM, field: 'title_zh', source: 'scoring', textValue: '标题', at: AT }
    ])
    const materials = readNewsMaterialsOf(store, ITEM)
    expect(materials?.text.fact_text).toBeUndefined()
    expect(materials?.failed).toEqual([{ field: 'fact_text', code: 'model-invalid-output' }])
  })

  it('没有素材行 → undefined（不是空对象）', () => {
    const store = createNewsMaterialStore(':memory:')
    expect(readNewsMaterialsOf(store, 'item-nothing')).toBeUndefined()
  })

  it('闭集外的字段名写库前就拒；失败行带了值也拒', () => {
    const store = createNewsMaterialStore(':memory:')
    expect(() => store.append([{ itemId: ITEM, field: 'prompt_text', source: 'scoring', textValue: '整段题面', at: AT }]))
      .toThrow('news-material-field-unknown:prompt_text')
    expect(() => store.append([{ itemId: ITEM, field: 'fact_text', source: 'scoring', textValue: '半截', unit: 'failed:x', at: AT }]))
      .toThrow('news-material-failed-row-has-value')
  })

  it('表结构里不许有 gzip / prompt / answer 列（用户 2026-12-13 的口径）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mi-news-material-'))
    try {
      const file = join(dir, 'material.sqlite')
      createNewsMaterialStore(file)
      const db = new DatabaseSync(file)
      const columns = (db.prepare('pragma table_info(news_material)').all() as Array<{ name: string }>).map(row => row.name)
      db.close()
      for (const forbidden of ['gzip', 'prompt', 'answer']) {
        expect(columns.some(column => column.toLowerCase().includes(forbidden)), forbidden).toBe(false)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStore } from '@platform/agent-hall'

/**
 * 殿首屏的「每只哨兵」（用户 2026-12-14 真机）：
 *
 * 现象：别的线当天刷满首页，某只生肖当天唯一那条被挤出第一页，读者第一眼像「它今天什么都没干」。
 * 改法：首屏那一页除常规 10 条外，把**每位 actor 最近一条可汇报行**并进来（`homeSentinels`）。
 *
 * 四种能反向变红的形状：
 * 1. 不加哨兵 → 那条被挤出首页（现状，红）；
 * 2. 加哨兵 → 必须在首页，且不与常规页重复（按 work_key 去重）；
 * 3. 折叠不变：同一条链只留最新一版，哨兵也按折叠后的行取；
 * 4. 跳过/无话可说的行不许被哨兵顶回首页。
 */
const TITLE = 'pages.intelligence.portal.dashboard.workLog.title'

function storeWithRows(): ReturnType<typeof createWorkLogStore> {
  const db = new DatabaseSync(':memory:')
  const store = createWorkLogStore(db)
  const base = Date.parse('2026-12-14T20:00:00.000Z')
  const append = (input: Readonly<{
    workKey: string; actorKey: 'zodiac-monkey' | 'zodiac-ox'; revision?: number; at: string
    titleKey: string; status?: 'running' | 'succeeded'; payload?: Record<string, unknown>
  }>): void => {
    store.appendWorkLog({
      workKey: input.workKey,
      revision: input.revision ?? 1,
      actorKey: input.actorKey,
      eventKind: 'work',
      status: input.status ?? 'succeeded',
      occurredAt: input.at,
      recordedAt: input.at,
      titleKey: input.titleKey,
      titleParams: { object: `对象 ${input.workKey}` },
      detailRef: {},
      payload: input.payload ?? { summary: `摘要 ${input.workKey}` }
    } as never)
  }
  // 丑牛：当天唯一一条，6 小时前（会被 200 条别线的行挤出首页）。
  append({
    workKey: 'interpretation:62190927-ox', actorKey: 'zodiac-ox',
    at: new Date(base - 6 * 3_600_000).toISOString(),
    titleKey: `${TITLE}.ox.interpretation`
  })
  // 申猴：今天刷了 200 条（越新越靠前）。
  for (let index = 0; index < 200; index += 1) {
    append({
      workKey: `run:monkey-${String(index)}`, actorKey: 'zodiac-monkey',
      at: new Date(base - index * 60_000).toISOString(),
      titleKey: `${TITLE}.monkey.aiAction`
    })
  }
  return store
}

describe('殿首屏每只哨兵（用户 2026-12-14）', () => {
  it('不加哨兵：丑牛那条被挤出首页（这是修复前的事实）', () => {
    const store = storeWithRows()
    const page = store.list({ limit: 10, reportableOnly: true })
    expect(page.items.length).toBeLessThanOrEqual(10)
    expect(page.items.some((item) => item.actorKey === 'zodiac-ox')).toBe(false)
  })

  it('加哨兵：丑牛那条必须在首页，且常规页仍是 10 条、不重复', () => {
    const store = storeWithRows()
    const page = store.list({ limit: 10, reportableOnly: true, homeSentinels: true })
    const ox = page.items.filter((item) => item.actorKey === 'zodiac-ox')
    expect(ox, '丑牛最近一条不在首页').toHaveLength(1)
    expect(ox[0]?.workKey).toBe('interpretation:62190927-ox')
    // 常规 10 条 + 哨兵各一只（这里只有丑牛一只在常规页外）。
    expect(page.items).toHaveLength(11)
    expect(new Set(page.items.map((item) => item.workKey)).size).toBe(page.items.length)
    // 页尾游标是本页最旧那条：翻页不会跳过行。
    const oldest = page.items.reduce((min, item) => (item.seq < min.seq ? item : min), page.items[0]!)
    expect(page.nextBeforeSeq).toBe(oldest.seq)
  })

  it('哨兵也按 work_key 折叠：同一条链只给最新一版', () => {
    const store = storeWithRows()
    store.appendWorkLog({
      workKey: 'interpretation:62190927-ox',
      revision: 2,
      actorKey: 'zodiac-ox',
      eventKind: 'work',
      status: 'succeeded',
      occurredAt: new Date(Date.parse('2026-12-14T20:30:00.000Z')).toISOString(),
      recordedAt: new Date(Date.parse('2026-12-14T20:30:00.000Z')).toISOString(),
      titleKey: `${TITLE}.ox.interpretation`,
      titleParams: { object: '对象 第二版' },
      detailRef: {},
      payload: { summary: '第二版摘要' }
    } as never)
    const page = store.list({ limit: 10, reportableOnly: true, homeSentinels: true })
    const same = page.items.filter((item) => item.workKey === 'interpretation:62190927-ox')
    expect(same).toHaveLength(1)
    expect(same[0]?.revision).toBe(2)
  })

  it('没有可汇报内容 / 被跳过的行，不许被哨兵顶回首页', () => {
    const db = new DatabaseSync(':memory:')
    const store = createWorkLogStore(db)
    const at = '2026-12-14T10:00:00.000Z'
    // 寅虎最新一条既无对象、无摘要、无记录数：哨兵不许把它顶上来。
    store.appendWorkLog({
      workKey: 'run:tiger-empty', revision: 1, actorKey: 'zodiac-tiger', eventKind: 'work',
      status: 'succeeded', occurredAt: at, recordedAt: at,
      titleKey: `${TITLE}.tiger.aiAction`, detailRef: {}, payload: {}
    } as never)
    // 未羊最新一条是 skipped：本来就不进列表，哨兵也不许带回来。
    store.appendWorkLog({
      workKey: 'trigger:goat-skipped', revision: 1, actorKey: 'zodiac-goat', eventKind: 'work',
      status: 'skipped', occurredAt: at, recordedAt: at, titleKey: `${TITLE}.goat.ruleTrigger`,
      triggerRuleId: 'signal.goat.test', detailRef: {}, payload: { summary: '越线但没跑' }
    } as never)
    for (let index = 0; index < 30; index += 1) {
      store.appendWorkLog({
        workKey: `run:monkey-${String(index)}`, revision: 1, actorKey: 'zodiac-monkey', eventKind: 'work',
        status: 'succeeded', occurredAt: at, recordedAt: at, titleKey: `${TITLE}.monkey.aiAction`,
        titleParams: { object: '别的线的行' }, detailRef: {}, payload: { summary: '别的线的摘要' }
      } as never)
    }
    const page = store.list({ limit: 10, reportableOnly: true, homeSentinels: true })
    expect(page.items.some((item) => item.workKey === 'run:tiger-empty')).toBe(false)
    expect(page.items.some((item) => item.workKey === 'trigger:goat-skipped')).toBe(false)
  })

  it('性能：真库形状下首页一次读 < 200ms', () => {
    const store = storeWithRows()
    const started = Date.now()
    store.list({ limit: 10, reportableOnly: true, homeSentinels: true })
    expect(Date.now() - started).toBeLessThan(200)
  })
})

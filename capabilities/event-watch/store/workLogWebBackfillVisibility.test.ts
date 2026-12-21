import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createEvidenceTaskRecorder, eventWatchWorkLogWritePoints } from '@capabilities/event-watch'
import { isReportableWorkLogOf } from '@platform/agent-hall/read/workLogListFilter'
import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { workLogText } from '@platform/i18n/workLogText'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})

/**
 * **回补/取证这一族也不许在殿里隐身**（用户 2026-12-15：「同理，看看回补这个事儿」）。
 *
 * 真库 26 行 `web-backfill:*` / `calendar-evidence:*`：有 `titleParams.object` 的 0 行，
 * 于是全被「可汇报」过滤筛掉——读者从来没在殿里见过任何一次取证。
 *
 * 判据：① 写完能过 `reportableOnly`；② 对象是**人话指标名**，不是 `US.…` 码、也不带国家；
 * ③ 标题模板能印出 `丑牛 · 网上取证 · <对象>`（中英各一条）；④ 认不出名字时**不写空对象**
 * （照实被筛，不造假对象）；⑤ 摘要先说「补的是什么 · 哪一期」。
 */
const T0 = '2026-12-15T00:30:00.000Z'

function harness() {
  const database = new DatabaseSync(':memory:')
  const workLog = createWorkLogStoreCore(database)
  return { database, workLog, points: eventWatchWorkLogWritePoints }
}

describe('W7 取证行：可汇报过滤下看得见', () => {
  it('有对象 → 进 list({reportableOnly:true})；对象是「续请失业金」不是码、不带国家', () => {
    const h = harness()
    expect(h.points.webBackfillRecorded({
      action: 'consensus', objectKey: 'US|US.JOBLESS_CLAIMS_CONTINUING.SA.COUNT|2026-M11',
      occurredAt: T0, state: 'failed', reasonCode: 'not-found'
    })).toBe(true)

    const page = h.workLog.list({ limit: 10, reportableOnly: true })
    expect(page.items.map((item) => item.workKey))
      .toEqual(['web-backfill:consensus:US|US.JOBLESS_CLAIMS_CONTINUING.SA.COUNT|2026-M11'])
    const row = page.items[0]!
    expect(row.titleParams.object).toBe('续请失业金')
    expect(String(row.titleParams.object)).not.toContain('US.')
    expect(String(row.titleParams.object), '对象只放指标名，不带国家').not.toContain('美国')
    expect(isReportableWorkLogOf({
      actorKey: 'zodiac-ox', titleParams: row.titleParams, summary: row.summary,
      detailRef: row.detailRef ?? {}
    })).toBe(true)
    h.database.close()
  })

  it('摘要先说「补的是什么 · 哪一期」（失败行也要有：否则和「没试过」长得一样）', () => {
    const h = harness()
    h.points.webBackfillRecorded({ action: 'official-source', objectKey: 'US|evt.oil-rig-count|2026-12-11',
      occurredAt: T0, state: 'failed', reasonCode: 'not-found' })
    expect(h.workLog.list({ limit: 1 }).items[0]!.summary).toBe('官网 · 2026-12-11 期')
    h.database.close()
  })

  it('补值上殿：时间（期次）· 事件（object）· 值（测度词＋原串）三样都在', () => {
    const h = harness()
    h.points.webBackfillRecorded({ action: 'official-source', objectKey: 'US|evt.oil-rig-count|2026-12-11',
      occurredAt: T0, state: 'done', domain: 'broker-radar.com', measure: 'actual', value: '472' })
    const row = h.workLog.list({ limit: 1 }).items[0]!
    // 用户 2026-12-15 原话：「补值要告诉十二生肖殿，我补了什么时间的什么事件的什么值」。
    expect(row.titleParams.object, '事件').toBe('石油钻井数')
    expect(row.summary, '时间 + 值 + 来源').toBe('官网 · 2026-12-11 期 · 实际 472 · 来自 broker-radar.com')
    h.database.close()
  })

  it('没有值就不硬凑（只有域名时不写空壳「实际 」）', () => {
    const h = harness()
    h.points.webBackfillRecorded({ action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-M11',
      occurredAt: T0, state: 'done', domain: 'bea.gov' })
    expect(h.workLog.list({ limit: 1 }).items[0]!.summary).toBe('网上共识 · 2026-11 期 · 来自 bea.gov')
    h.database.close()
  })

  it('补到值：摘要「补什么 · 期次 · 值已写入，来自 <域名>」', () => {
    const h = harness()
    h.points.webBackfillRecorded({ action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-M11',
      occurredAt: T0, state: 'done', domain: 'bea.gov', measure: 'consensus', value: '3.7%' })
    // 三样一起上殿：期次（时间）· 测度词＋值 · 来源域名。
    expect(h.workLog.list({ limit: 1 }).items[0]!.summary)
      .toBe('网上共识 · 2026-11 期 · 网上共识 3.7% · 来自 bea.gov')
    h.database.close()
  })

  it('名字认不出：不写空对象，照实不进殿（不造假对象）', () => {
    const h = harness()
    h.points.webBackfillRecorded({ action: 'consensus', objectKey: 'US|NOT.A.KNOWN.CODE|2026-M11',
      occurredAt: T0, state: 'failed', reasonCode: 'not-found' })
    const row = h.workLog.list({ limit: 1 }).items[0]!
    expect(row.titleParams).not.toHaveProperty('object')
    // 摘要还在（它说的是「补什么」），所以这一行仍可汇报——对象格由渲染侧落「对象未提供」。
    expect(isReportableWorkLogOf({
      actorKey: 'zodiac-ox', titleParams: row.titleParams, summary: row.summary, detailRef: row.detailRef ?? {}
    })).toBe(true)
    h.database.close()
  })
})

describe('标题模板能印出对象（中英各一条）', () => {
  const render = (template: string, params: Record<string, string>): string =>
    template.replace(/\{(\w+)\}/gu, (_match, name: string) => params[name] ?? '')

  it('丑牛 · 网上取证 · 续请失业金 / Ox · Web evidence · 续请失业金', () => {
    expect(render(workLogText['zh-CN'].title.ox.webBackfill, { object: '续请失业金' }))
      .toBe('丑牛 · 网上取证 · 续请失业金')
    expect(render(workLogText['en-US'].title.ox.webBackfill, { object: '续请失业金' }))
      .toBe('Ox · Web evidence · 续请失业金')
    // 播报那条的槽位没被这次改动碰坏（同一个对象：模板里有 {object}）。
    expect(workLogText['zh-CN'].title.ox.calendarBroadcast).toContain('{object}')
  })
})

describe('任务链那一行也带对象', () => {
  it('calendar-evidence 行有 object（与尝试行同一个取名）', () => {
    const h = harness()
    const record = createEvidenceTaskRecorder({ database: h.database, workLog: h.workLog })
    record({ requestKey: 'consensus|US|US.CPI.NSA.YOY|2026-M11', status: 'running', step: 'accepted',
      occurredAt: T0, objectKey: 'US|US.CPI.NSA.YOY|2026-M11' })
    const row = h.workLog.list({ limit: 1 }).items[0]!
    expect(row.workKey).toBe('calendar-evidence:consensus|US|US.CPI.NSA.YOY|2026-M11')
    expect(row.titleParams.object).toBe('CPI 年率')
    h.database.close()
  })
})

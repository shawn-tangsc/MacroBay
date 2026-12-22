import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { eventWatchWorkLogWritePoints } from '@capabilities/event-watch'
import { isReportableWorkLogOf } from '@platform/agent-hall/read/workLogListFilter'
import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { workLogText } from '@platform/i18n/workLogText'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})

/**
 * **解读出稿那行必须能在殿里看见**（用户 2026-12-15：推送收到了，殿里三行全不见）。
 *
 * 根因：2026-12-14 的「可汇报」过滤要求 有对象 / 有摘要 / 有记录数 / 对账过，而 W8 解读行只写
 * `detailRef` 指针——四项都不满足，整行被筛掉。
 *
 * 判据：① 出稿后那行**真的**出现在 `list({reportableOnly:true})` 里（走读口，不只看写点）；
 * ② 对象是读者看得懂的那句（事件名 · `YYYY-MM 期`），不是指标码；③ 拿不到名字时**不写空对象**
 * （空对象照样被筛，且多一份假内容）。
 */
const T0 = '2026-12-15T00:00:01.000Z'

function harness() {
  const database = new DatabaseSync(':memory:')
  const workLog = createWorkLogStoreCore(database)
  return { database, workLog, points: eventWatchWorkLogWritePoints }
}

describe('W8 解读行：可汇报过滤下仍看得见', () => {
  it('带对象 → 进 list({reportableOnly:true})，且对象是「人话名 · 2026-11 期」', () => {
    const h = harness()
    expect(h.points.interpretationRecorded({
      eventKey: 'uuid-core-cpi', dataKey: 'hash-1', occurredAt: T0,
      object: '核心 CPI 年率 · 2026-11 期'
    })).toBe(true)

    const page = h.workLog.list({ limit: 10, reportableOnly: true })
    expect(page.items.map((item) => item.workKey)).toEqual(['interpretation:uuid-core-cpi'])
    const row = page.items[0]!
    expect(row.titleParams.object, '读者看到的是名字，不是指标码').toBe('核心 CPI 年率 · 2026-11 期')
    expect(String(row.titleParams.object)).not.toContain('US.')
    // 判据本身也同意：这一行「有话说」。
    expect(isReportableWorkLogOf({
      actorKey: 'zodiac-ox', titleParams: row.titleParams, detailRef: row.detailRef ?? {}
    })).toBe(true)
    h.database.close()
  })

  it('没对象（拿不到名字）→ 仍是不可汇报，不进殿首屏（不写空对象凑数）', () => {
    const h = harness()
    h.points.interpretationRecorded({ eventKey: 'uuid-no-name', dataKey: 'hash-2', occurredAt: T0 })
    expect(h.workLog.list({ limit: 10, reportableOnly: true }).items).toEqual([])
    // 行本身还在库里（日志是账，不是展示品）。
    expect(h.workLog.list({ limit: 10 }).items.map((item) => item.workKey))
      .toEqual(['interpretation:uuid-no-name'])
    h.database.close()
  })

  it('没对象 → 走无槽位标题键：标题里不许留字面 `{object}`', () => {
    const h = harness()
    h.points.interpretationRecorded({ eventKey: 'uuid-no-name-2', dataKey: 'hash-6', occurredAt: T0 })
    const row = h.workLog.list({ limit: 1 }).items[0]!
    expect(row.titleKey).toBe('pages.intelligence.portal.dashboard.workLog.title.ox.interpretationNoObject')
    expect(workLogText['zh-CN'].title.ox.interpretationNoObject).toBe('丑牛 · 发布解读')
    expect(workLogText['zh-CN'].title.ox.interpretationNoObject).not.toContain('{')
    expect(workLogText['en-US'].title.ox.interpretationNoObject).toBe('Ox · Release interpretation')
    h.database.close()
  })

  it('标题键是解读自己的那一份（不是 aiAction、不是播报）：模板印得出「丑牛 · 发布解读 · <对象>」', () => {
    const h = harness()
    h.points.interpretationRecorded({
      eventKey: 'uuid-ism', dataKey: 'hash-4', occurredAt: T0, object: 'ISM 服务业 · 2026-11 期'
    })
    const row = h.workLog.list({ limit: 1 }).items[0]!
    expect(row.titleKey).toBe('pages.intelligence.portal.dashboard.workLog.title.ox.interpretation')
    expect(row.titleKey).not.toContain('aiAction')
    expect(row.titleKey).not.toContain('calendarBroadcast')
    const rendered = workLogText['zh-CN'].title.ox.interpretation
      .replace(/\{(\w+)\}/gu, (_match, name: string) => String((row.titleParams as Record<string, unknown>)[name] ?? ''))
    expect(rendered).toBe('丑牛 · 发布解读 · ISM 服务业 · 2026-11 期')
    // 英文那一份同槽位。
    expect(workLogText['en-US'].title.ox.interpretation.replace('{object}', 'ISM services'))
      .toBe('Ox · Release interpretation · ISM services')
    h.database.close()
  })

  it('三条不许串：播报仍是 calendarBroadcast、取证仍是 webBackfill', () => {
    const h = harness()
    h.points.broadcastSaved({ batchId: 'b-1', occurredAt: T0, titleParams: { object: 'CPI 年率' } })
    h.points.webBackfillRecorded({ action: 'consensus', objectKey: 'US|US.CPI.NSA.YOY|2026-11',
      occurredAt: T0, state: 'done', domain: 'bea.gov' })
    h.points.interpretationRecorded({ eventKey: 'uuid-1', dataKey: 'k', occurredAt: T0, object: 'CPI 年率 · 2026-11 期' })
    const byKind = new Map(h.workLog.list({ limit: 10 }).items.map((item) => [item.workKey.split(':')[0]!, item.titleKey]))
    expect(byKind.get('broadcast')).toContain('calendarBroadcast')
    expect(byKind.get('web-backfill')).toContain('webBackfill')
    expect(byKind.get('interpretation')).toContain('interpretation')
    h.database.close()
  })

  it('正文一个字都不进日志：照样只有指针（口径不变）', () => {
    const h = harness()
    h.points.interpretationRecorded({
      eventKey: 'uuid-core-cpi', dataKey: 'hash-3', occurredAt: T0, object: '核心 CPI 年率 · 2026-11 期'
    })
    const row = h.workLog.list({ limit: 1 }).items[0]!
    expect(row.detailRef).toMatchObject({ table: 'mi_macro_calendar_event_interpretation' })
    expect(JSON.stringify(row)).not.toContain('高于预期')
    expect(row.payload ?? {}).toEqual({})
    h.database.close()
  })
})

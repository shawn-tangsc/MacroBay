import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStore } from './workLogStore'
import { createWorkLogWritePoints } from './workLogWritePoints'
import { isReportableWorkLogOf } from './workLogListFilter'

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
  const workLog = createWorkLogStore(database)
  return { database, workLog, points: createWorkLogWritePoints({ database, workLog }) }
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

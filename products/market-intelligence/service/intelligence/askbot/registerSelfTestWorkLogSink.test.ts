import { DatabaseSync } from 'node:sqlite'

import { beforeEach, describe, expect, it } from 'vitest'

import {
  deliverGroupSelfTestOutcome,
  forgetGroupSelfTestOutcomeSinkForTest
} from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupSelfTestSink'

import { workLogPolicy } from '../../../contracts/workLog'
import { createWorkLogStore } from '../store/workLogStore'
import { registerSelfTestWorkLogSink } from './registerSelfTestWorkLogSink'

/**
 * 「测试群能力」结果的**产品侧落点**守卫（2026-12-13）：
 *
 * 1. 小道童那一行必须落下来，payload 里每步是**各角色自己交的原文 + 各自的时刻与用时**
 *    （早先两行共用一个时刻、`ms` 一律 0，详情里的「时刻 · 用时」两列是假数据）；
 * 2. 灰着的生肖（午马/亥猪）没有写点：那一行不写，但**要留日志说清为什么没那行**，不许静默；
 * 3. 推失败/没给推送入口都不作废自测结论，也不假装推过。
 */
function seeded() {
  const db = new DatabaseSync(':memory:')
  const store = createWorkLogStore(db)
  const logs: Array<Record<string, unknown>> = []
  return { db, store, logs }
}

const rowsOf = (db: DatabaseSync): Record<string, unknown>[] =>
  db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]

const payloadOf = (row: Record<string, unknown> | undefined): Record<string, unknown> =>
  JSON.parse(String(row?.payload_json ?? '{}')) as Record<string, unknown>

beforeEach(() => { forgetGroupSelfTestOutcomeSinkForTest() })

describe('测试群能力：产品侧写记录', () => {
  it('通过后落一行小道童：每步各有原文、时刻与用时', async () => {
    const { db, store, logs } = seeded()
    registerSelfTestWorkLogSink({ workLog: store, log: (level, event, fields) => logs.push({ level, event, ...fields }) })

    const delivered = await deliverGroupSelfTestOutcome({
      roomName: '测试 · 二人接龙 · 12:00',
      ok: true,
      step: 'done',
      detail: '通过',
      seconds: 6,
      steps: [
        { actorKey: '午马 · 复盘台', summary: '3.14（我交的随机数）', at: Date.parse('2026-12-13T04:00:01.000Z'), ms: 1_200 },
        { actorKey: '亥猪 · 交易厅', summary: '2.72（我交的随机数）', at: Date.parse('2026-12-13T04:00:04.000Z'), ms: 3_000 }
      ]
    })
    expect(delivered).toBe(true)

    const rows = rowsOf(db)
    const chief = rows.find((row) => row.actor_key === 'chief')
    expect(chief).toBeDefined()
    expect(chief?.work_key).toBe('selftest:测试 · 二人接龙 · 12:00')

    const payload = payloadOf(chief)
    expect(payload.steps).toEqual([
      { at: '2026-12-13T04:00:01.000Z', actor: '午马 · 复盘台', data: '3.14（我交的随机数）', ms: 1_200 },
      { at: '2026-12-13T04:00:04.000Z', actor: '亥猪 · 交易厅', data: '2.72（我交的随机数）', ms: 3_000 }
    ])
    // 详情抽屉的「点了谁 / 交接给谁」两行靠这两个字段，不是页面自己猜。
    expect(payload.calledFirst).toBe('午马 · 复盘台')
    expect(payload.handoff).toBe('亥猪 · 交易厅')
    expect(payload.channel).toBe('手机已送达')

    // 占位词不许出现：存的是各角色自己交的原文。
    expect(JSON.stringify(payload)).not.toContain('已交')

    // 灰着的两只没有写点：不写行，但日志里能查到为什么（早先这里静默吞掉）。
    const skipped = logs.filter((entry) => entry.event === 'bypass-embed.self-test-record-skipped')
    expect(skipped).toHaveLength(2)
    expect(skipped.map((entry) => entry.actorKey)).toEqual(['午马 · 复盘台', '亥猪 · 交易厅'])
    expect(rows.filter((row) => String(row.actor_key).startsWith('zodiac-'))).toHaveLength(0)
  })

  it('平台没带时刻/用时：回落到写入时刻、用时 0，不编造耗时', async () => {
    const { db, store } = seeded()
    registerSelfTestWorkLogSink({ workLog: store })

    await deliverGroupSelfTestOutcome({
      roomName: '测试 · 二人接龙 · 12:05',
      ok: false,
      step: 'call-second',
      detail: '卡在交接：午马 回了，但没把活交给 亥猪（60 秒）',
      seconds: 60,
      steps: [{ actorKey: '午马 · 复盘台', summary: '1.0' }]
    })

    const chief = rowsOf(db).find((row) => row.actor_key === 'chief')
    expect(chief?.status).toBe('failed')
    const steps = payloadOf(chief).steps as Array<Record<string, unknown>>
    expect(steps[0]!.ms).toBe(0)
    expect(typeof steps[0]!.at).toBe('string')
    expect(String(steps[0]!.at)).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/)
  })

  it('启用中的生肖照写一行；推送入口缺失时不推、不报错', async () => {
    const { db, store } = seeded()
    const sent: unknown[] = []
    registerSelfTestWorkLogSink({
      workLog: store,
      submitNotification: async (request) => { sent.push(request); throw new Error('channel-down') }
    })

    await expect(deliverGroupSelfTestOutcome({
      roomName: '测试 · 二人接龙 · 12:10',
      ok: true,
      step: 'done',
      detail: '通过',
      seconds: 3,
      steps: [{ actorKey: '巳蛇 · 新闻编辑部', summary: '0.5', at: Date.parse('2026-12-13T04:10:00.000Z'), ms: 900 }]
    })).resolves.toBe(true)

    const zodiacRows = rowsOf(db).filter((row) => String(row.actor_key) === 'zodiac-snake')
    expect(zodiacRows).toHaveLength(1)
    expect(sent).toHaveLength(1)
    // 推失败不作废自测结论：小道童那一行照样在。
    expect(rowsOf(db).some((row) => row.actor_key === 'chief')).toBe(true)
  })
})

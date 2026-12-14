/**
 * 兜底收口写下的那条记录（用户 2026-12-14）：**不改稿、不换署名**。
 *
 * 断言的是数据本身：正文与群里最后一版逐字相等（零处理）；记录挂业务线属主；payload 标清是谁代报的。
 */
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStore } from '../store/workLogStore'
import { FALLBACK_RECORD_NOTE, objectOfRoomNameOf, postGenerationFallbackFinishPortOf } from './postGenerationFallbackFinish'
import { workLogPolicy } from '../../../contracts/workLog'

const room = '巳蛇 · 生成帖子 · Bitcoin OG Wallet Moves 3,901 BTC 13:11:00'
const body = '<稿> 北京时间 12 月 14 日 6:27，一个休眠了六年多的钱包把 3,901 枚 $BTC（1.8585 亿美元）挪进新地址——链上动了，交易所一枚没进。\n\n所以这是潜在卖压，不是已经卖出的抛压。'

function storeOf() {
  const db = new DatabaseSync(':memory:')
  const store = createWorkLogStore(db)
  return { db, store }
}

describe('小道童兜底补记：正文逐字、署名不变、标清谁代报', () => {
  it('① 正文与群里最后一版逐字相等；payload 标「小道童兜底补记（业务侧未上报）」', () => {
    const { db, store } = storeOf()
    const port = postGenerationFallbackFinishPortOf(store)
    const result = port({ roomName: room, status: 'succeeded', detail: '稿已定稿', body, at: Date.parse('2026-12-14T14:22:00.000Z') })
    expect(result.ok).toBe(true)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows).toHaveLength(1)
    // 署名仍是这条业务线的属主（不换成小道童）。
    expect(rows[0]!.actor_key).toBe('zodiac-snake')
    const payload = JSON.parse(String(rows[0]!.payload_json)) as Record<string, unknown>
    // 零处理：存的原文与群里那段逐字相等（不是包含）。
    expect((payload.news as Record<string, unknown>).body).toBe(body)
    expect((payload.fallback as Record<string, unknown>).reason).toBe(FALLBACK_RECORD_NOTE)
    expect(String(payload.detail)).toContain(FALLBACK_RECORD_NOTE)
    // 推送/详情读的 post：只走既有那一处切稿（【正文】/【回执】标记去掉），没有标记就原样。
    expect((payload.post as Record<string, unknown>).body).toBe(body)
    const detailRef = JSON.parse(String(rows[0]!.detail_ref_json)) as Record<string, unknown>
    expect(detailRef.fallback).toBe(true)
    expect(detailRef.reportedBy).toBe('chief')
    expect(detailRef.groupName).toBe(room)
  })

  it('② 对象取群名第三段（去掉末尾时刻），与正常记录同一句式', () => {
    expect(objectOfRoomNameOf(room)).toBe('关于〈Bitcoin OG Wallet Moves 3,901 BTC〉的帖子')
  })

  it('③ 写库失败：如实回 append-failed，不假装收口', () => {
    const port = postGenerationFallbackFinishPortOf({
      appendWorkLog: () => { throw new Error('db-locked') }
    } as never)
    const result = port({ roomName: room, status: 'failed', detail: '没成', body: '正文', at: 1 })
    expect(result.ok).toBe(false)
    expect(result.ok === false ? result.reason : '').toContain('db-locked')
  })
})

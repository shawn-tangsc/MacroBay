import { describe, expect, it, vi } from 'vitest'

import {
  CALENDAR_EVIDENCE_GROUP_PREFIX, evidenceGroupMembers, evidenceGroupNameOf, requestEvidenceGroup
} from './calendarEvidenceGroup'

/**
 * 一件事一个群（用户 2026-12-11）：只给读者**手动派**的那一条建群，自动拍不建。
 * 本文件钉的是「请求/回执/旁路」三件事——建群失败只是「群未建·原因」，不许影响取证。
 */
describe('取证建群：请求与回执', () => {
  it('askBot 回一行 GROUP: → created，群名照回执', async () => {
    const askBot = vi.fn(async () => ({ text: '好的\nGROUP:取证·CPI 年率\n' })) as never
    const result = await requestEvidenceGroup({ askBot, eventName: 'CPI 年率', nowMs: Date.parse('2026-12-11T10:20:00.000Z') })
    expect(result).toEqual({ state: 'created', groupName: '取证·CPI 年率' })
    expect(askBot).toHaveBeenCalledTimes(1)
  })

  it('没有 askBot → not-requested（装配没接线不算失败，也不建群）', async () => {
    expect(await requestEvidenceGroup({ nowMs: 0 })).toEqual({ state: 'not-requested' })
  })

  it('回执里没有整行 GROUP: / 抛错 → unavailable 带原因（任务照常取证，不判失败）', async () => {
    const silent = vi.fn(async () => ({ text: '建好了，群名叫取证·CPI' })) as never
    expect((await requestEvidenceGroup({ askBot: silent, nowMs: 0 })).state).toBe('unavailable')
    const thrown = vi.fn(async () => { throw new Error('ask-bot-offline') }) as never
    const failed = await requestEvidenceGroup({ askBot: thrown, nowMs: 0 })
    expect(failed).toMatchObject({ state: 'unavailable', reason: 'ask-bot-offline' })
  })

  it('群名全中文、不带 uuid/英文长串；没有中文标题就退回时分', () => {
    // 群名只留中文（英文/编号一律去掉，与巳蛇那套同一个截断规则）。
    expect(evidenceGroupNameOf('CPI 年率（2026-11）', Date.parse('2026-12-11T10:20:00.000Z')))
      .toBe(`${CALENDAR_EVIDENCE_GROUP_PREFIX}年率`)
    expect(evidenceGroupNameOf('US.CPI.NSA.YOY', Date.parse('2026-12-11T10:20:00.000Z')))
      .toMatch(/^取证·\d{2}:\d{2}$/u)
  })

  it('群成员从角色表取：宿主 + 丑牛 + 其下小弟，名字里不出现 id', () => {
    const members = evidenceGroupMembers()
    expect(members.names.length).toBeGreaterThanOrEqual(2)
    for (const name of members.names) expect(name).not.toMatch(/[a-z]|uuid/iu)
  })
})

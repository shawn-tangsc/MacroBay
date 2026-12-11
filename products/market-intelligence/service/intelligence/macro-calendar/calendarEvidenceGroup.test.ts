import { describe, expect, it, vi } from 'vitest'

import {
  CALENDAR_EVIDENCE_GROUP_PREFIX, evidenceGroupMembers, evidenceGroupNameOf, requestEvidenceGroup
} from './calendarEvidenceGroup'
import { GROUP_NAME_TITLE_MAX_CHARS } from '../askbot/publishGroupRequest'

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

  it('群名保留大写缩略词、去掉编号与整串指标码；认不出名字就退回时分', () => {
    // 用户 2026-12-12：CPI/PPI 这类缩写不许被吃掉，否则同刻两条中文相同就同名。
    expect(evidenceGroupNameOf('CPI 年率（2026-11）', Date.parse('2026-12-11T10:20:00.000Z')))
      .toBe(`${CALENDAR_EVIDENCE_GROUP_PREFIX}CPI 年率`)
    // 整串指标码不是指标名：没有可用名字就退回时分（不把码写进群名）。
    expect(evidenceGroupNameOf('US.CPI.NSA.YOY', Date.parse('2026-12-11T10:20:00.000Z')))
      .toMatch(/^取证·\d{2}:\d{2}$/u)
  })

  it('① 美国核心 CPI 年率 → 群名含 CPI，不含整串指标码与 uuid', () => {
    const name = evidenceGroupNameOf('美国核心 CPI 年率 (US.CPI.NSA.YOY, 6f1c0d6e-2f5a-4b7c-9d21-0e3b7f1a2c4d)',
      Date.parse('2026-12-11T10:20:00.000Z'))
    expect(name).toContain('CPI')
    expect(name).not.toContain('US.CPI.NSA.YOY')
    expect(name).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/iu)
    expect(name.startsWith(CALENDAR_EVIDENCE_GROUP_PREFIX)).toBe(true)
  })

  it('② 超长名截断后仍含缩略词，且标题不长于上限', () => {
    const name = evidenceGroupNameOf('美国核心消费者物价指数 CPI 年率（季调后）',
      Date.parse('2026-12-11T10:20:00.000Z'))
    expect(name).toContain('CPI')
    expect(name.slice(CALENDAR_EVIDENCE_GROUP_PREFIX.length).length).toBeLessThanOrEqual(GROUP_NAME_TITLE_MAX_CHARS)
    expect(name.endsWith('·')).toBe(false)
  })

  it('③ 同刻两条中文近似（核心 CPI / 核心 PPI）群名不同', () => {
    const cpi = evidenceGroupNameOf('核心 CPI 年率', Date.parse('2026-12-11T10:20:00.000Z'))
    const ppi = evidenceGroupNameOf('核心 PPI 年率', Date.parse('2026-12-11T10:20:00.000Z'))
    expect(cpi).not.toBe(ppi)
    expect(cpi).toContain('CPI')
    expect(ppi).toContain('PPI')
  })

  it('群成员从角色表取：宿主 + 丑牛 + 其下小弟，名字里不出现 id', () => {
    const members = evidenceGroupMembers()
    expect(members.names.length).toBeGreaterThanOrEqual(2)
    for (const name of members.names) expect(name).not.toMatch(/[a-z]|uuid/iu)
  })
})

import { describe, expect, it, vi } from 'vitest'

import {
  CALENDAR_EVIDENCE_GROUP_PREFIX, EVIDENCE_GROUP_NOTICE_MAX_CHARS, evidenceGroupMembers,
  evidenceGroupNameOf, requestEvidenceGroup
} from '@capabilities/event-watch'
import { GROUP_NAME_TITLE_MAX_CHARS } from '@platform/ai/agent/capabilities/group'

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

  /**
   * **建群一律走 `groupCreate.ts` 那一处**（Chief 2026-12-12 接口口径）：90 秒单问闸 + 补问两次。
   * 真机教训：40 秒后回执被 45 秒闸判成失败，群其实建成了。
   */
  it('首问没回 GROUP → 补问拿到 GROUP: 认成功，并标迟到回执', async () => {
    const askBot = vi.fn()
      .mockResolvedValueOnce({ text: '好的，正在建群' })
      .mockResolvedValueOnce({ text: 'GROUP:取证·CPI 年率' }) as never
    const result = await requestEvidenceGroup({ askBot, eventName: 'CPI 年率', nowMs: 0 })
    expect(result).toEqual({ state: 'created', groupName: '取证·CPI 年率', lateReceipt: true })
    expect(askBot).toHaveBeenCalledTimes(2)
  })

  it('补问回 NONE → 群未建，原因 group-create-refused；取证照常', async () => {
    const askBot = vi.fn()
      .mockResolvedValueOnce({ text: '正在处理' })
      .mockResolvedValueOnce({ text: 'NONE' }) as never
    expect(await requestEvidenceGroup({ askBot, nowMs: 0 }))
      .toMatchObject({ state: 'unavailable', reason: 'group-create-refused' })
  })

  it('补问最多两次：三问都没回执就停，不再多问', async () => {
    const askBot = vi.fn(async () => ({ text: '还没好' })) as never
    expect((await requestEvidenceGroup({ askBot, nowMs: 0 })).state).toBe('unavailable')
    expect(askBot).toHaveBeenCalledTimes(3)
  })

  it('公告随同一次建群请求给出：≤300 字、四样齐全、不加 NOTICE 回执', async () => {
    const goals: string[] = []
    const askBot = (async (request: Readonly<{ goal: string }>) => {
      goals.push(request.goal)
      return { ok: true as const, text: 'GROUP:取证·美国核心 CPI 年率', status: 'ok' as const }
    }) as never
    await requestEvidenceGroup({ askBot, eventName: '美国核心 CPI 年率', periodKey: '2026-11',
      nowMs: Date.parse('2026-12-12T01:00:00.000Z') })

    expect(goals, '公告塞进建群那一句，不单开一轮问答').toHaveLength(1)
    const [goal] = goals
    expect(goal).toContain('群公告')
    expect(goal).toContain('美国核心 CPI 年率')
    expect(goal).toContain('2026-11 期')
    // 谁交给谁、干完就停、写到殿里：四样里另外三样（名字从角色表取，用例不钉具体名字）。
    expect(goal).toMatch(/交给谁：[^\n]+ → [^\n]+。/u)
    expect(goal).toContain('干完就停')
    expect(goal).toContain('十二生肖殿')
    // 公告本体不超过 300 字（按字符量，不按字节）。
    const notice = goal.split('原样照设、不要改写、不要补充：\n')[1]?.split('\n两件都做完只回一行')[0] ?? ''
    expect(notice.length).toBeGreaterThan(0)
    expect(notice.length).toBeLessThanOrEqual(EVIDENCE_GROUP_NOTICE_MAX_CHARS)
    // 不新增回执形状：公告这一段里不夹带任何「回执行」（请求正文本身有协议说明，那是建群请求的）。
    expect(notice).not.toContain('NOTICE:')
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

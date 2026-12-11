import { describe, expect, it } from 'vitest'

import { agentRoles, writerRoles } from '../../../contracts/agentRoles'

import {
  GROUP_KICKOFF_MATERIAL_MAX_CHARS, GROUP_NOTICE, buildDissolveRequestGoal, buildGroupKickoffRequestGoal,
  buildGroupName, buildGroupNoticeRequestGoal, buildGroupRequestGoal, groupMemberNames,
  parseDissolveReply, parseGroupReply, parseKickoffReply, parseNoticeReply
} from './publishGroupRequest'

/**
 * 一帖一群的请求与回执（2026-12-11）。
 *
 * 守三件：① 请求里点名「小道童一卦」与群名规则（`一帖·<requestKey>`），并要求只回一行；
 * ② 回执**只认整行开头**，写在句子里的不算；③ 没有那一行就是 `null`——调用方落回一帖一会话。
 */
describe('一帖一群：请求与回执', () => {
  it('建群请求：群名规则＋六个成员全名（宿主、巳蛇、四个写手）＋只回一行', () => {
    const { names, missing } = groupMemberNames()
    // 用户 2026-12-11 真机：群成员只有小道童＋巳蛇，四个小弟一个没拉。
    expect(names).toEqual([
      '小道童一卦', '巳蛇 · 新闻编辑部', '白鳞 · 选题', '青鳞 · 快讯', '墨鳞 · 深度', '金鳞 · 盘口'
    ])
    expect(missing).toEqual([])
    const groupName = buildGroupName({ materialTitle: '矿企抛售 75,941 枚 BTC', now: 1_000 })
    const goal = buildGroupRequestGoal(groupName, names)
    expect(goal).toContain(groupName)
    for (const name of names) expect(goal).toContain(name)
    expect(goal).toContain('GROUP:<群名>')
  })

  it('群名只写「这单在写什么」：中文标题取前 12 字，纯英文/无标题用时分兜底', () => {
    const chinese = buildGroupName({ materialTitle: '矿企抛售 75,941 枚 BTC，价格跌了', now: Date.parse('2026-12-11T14:15:00Z') })
    expect(chinese.startsWith('写帖·')).toBe(true)
    expect(chinese).toContain('矿企抛售')
    for (const fragment of ['liuyao', 'post', '-2026']) expect(chinese).not.toContain(fragment)
    expect(chinese).toMatch(/^[\u4e00-\u9fa5A-Z0-9· ：]+$/u)

    const english = buildGroupName({ materialTitle: 'MARA sells BTC', now: Date.parse('2026-12-11T14:15:00Z') })
    expect(english).toMatch(/^写帖·\d{2}:\d{2}$/u)
    expect(english).not.toContain('MARA')

    const none = buildGroupName({ now: Date.parse('2026-12-11T14:15:00Z') })
    expect(none).toMatch(/^写帖·\d{2}:\d{2}$/u)
    expect(none.length).toBeLessThanOrEqual(20)

    const long = buildGroupName({ materialTitle: '这是一个非常非常长的标题一二三四五六七八九十甲乙丙丁', now: 1_000 })
    expect(long.length).toBeLessThanOrEqual(15)
  })

  it('角色表缺一个写手：其余成员照给、缺的记下来（不拦建群）', () => {
    const roles = [...agentRoles, ...writerRoles].filter((role) => role.agentId !== 'publish-writer-bailin')
    const { names, missing } = groupMemberNames({ roles })
    expect(names).toEqual(['小道童一卦', '巳蛇 · 新闻编辑部', '青鳞 · 快讯', '墨鳞 · 深度', '金鳞 · 盘口'])
    expect(missing).toEqual(['publish-writer-bailin'])
  })

  it('群公告：设公告请求带上公告全文（一处常量），回执只认 NOTICE: 行', () => {
    const goal = buildGroupNoticeRequestGoal('一帖·abc')
    expect(goal).toContain('本群只为这一单')
    expect(goal).toContain(GROUP_NOTICE)
    expect(parseNoticeReply('NOTICE:ok')).toBe(true)
    expect(parseNoticeReply('设好了')).toBe(false)
  })

  it('群内开场：素材与问题原样贴进去，超长截断并标明', () => {
    const goal = buildGroupKickoffRequestGoal({ groupName: '一帖·abc', material: '标题：量子偷币\n问题：这条对持币的人意味着什么' })
    expect(goal).toContain('一帖·abc')
    expect(goal).toContain('标题：量子偷币')
    expect(goal).toContain('这条对持币的人意味着什么')
    expect(goal).toContain('这一单要写一篇帖子发出去。')
    const long = buildGroupKickoffRequestGoal({ groupName: 'g', material: 'x'.repeat(GROUP_KICKOFF_MATERIAL_MAX_CHARS + 10) })
    expect(long).toContain('[素材已截断]')
    expect(parseKickoffReply('KICKOFF:ok')).toBe(true)
    expect(parseKickoffReply('好，发好了')).toBe(false)
  })

  it('只认整行开头：句子里的 GROUP: 不算', () => {
    expect(parseGroupReply('GROUP:一帖·abc')).toBe('一帖·abc')
    expect(parseGroupReply('好的，建好了\nGROUP:一帖·abc\n解散随时说')).toBe('一帖·abc')
    // 写在解释里 —— 不算（避免把「我建议用 GROUP:xxx」当结果）。
    expect(parseGroupReply('我会回 GROUP:一帖·abc 这样一行')).toBeNull()
    expect(parseGroupReply('GROUP：一帖·abc')).toBeNull() // 全角冒号不是约定的前缀
    expect(parseGroupReply('GROUP:')).toBeNull()
    expect(parseGroupReply('')).toBeNull()
  })

  it('解散回执同理：有 DISSOLVE: 行就算成，没有就是没有', () => {
    expect(parseDissolveReply('DISSOLVE:一帖·abc')).toBe(true)
    expect(parseDissolveReply('群已解散')).toBe(false)
    expect(buildDissolveRequestGoal('一帖·abc')).toContain('DISSOLVE:一帖·abc')
  })
})

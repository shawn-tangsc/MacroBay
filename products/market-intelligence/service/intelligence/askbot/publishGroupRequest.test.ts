import { describe, expect, it } from 'vitest'

import { agentRoles, writerRoles } from '../../../contracts/agentRoles'

import {
  buildDissolveRequestGoal, buildGroupRequestGoal, groupMemberNames, groupNameOf,
  parseDissolveReply, parseGroupReply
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
      '小道童一卦', '巳蛇 · 审稿发帖', '白鳞 · 选题', '青鳞 · 快讯', '墨鳞 · 深度', '金鳞 · 盘口'
    ])
    expect(missing).toEqual([])
    const goal = buildGroupRequestGoal('liuyao-post-1', names)
    expect(groupNameOf('liuyao-post-1')).toBe('一帖·liuyao-post-1')
    expect(goal).toContain('一帖·liuyao-post-1')
    for (const name of names) expect(goal).toContain(name)
    expect(goal).toContain('GROUP:<群名>')
  })

  it('角色表缺一个写手：其余成员照给、缺的记下来（不拦建群）', () => {
    const roles = [...agentRoles, ...writerRoles].filter((role) => role.agentId !== 'publish-writer-bailin')
    const { names, missing } = groupMemberNames({ roles })
    expect(names).toEqual(['小道童一卦', '巳蛇 · 审稿发帖', '青鳞 · 快讯', '墨鳞 · 深度', '金鳞 · 盘口'])
    expect(missing).toEqual(['publish-writer-bailin'])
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

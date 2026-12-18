import { describe, expect, it, vi } from 'vitest'

import {
  GROUP_CREATE_TIMEOUT_MS,
  GROUP_HOST_BOT,
  GROUP_REPLY_PREFIX,
  buildDissolveRequestGoal,
  buildGroupName,
  buildGroupNoticeRequestGoal,
  buildGroupRequestGoal,
  createGroupWithProbes,
  groupMemberNames,
  nameFingerprint,
  parseDissolveReply,
  parseGroupNoticeStatus,
  parseGroupReply,
  parseNoticeResult,
  planGroupName,
  shortOrderId
} from './index'

const ROLES = [
  { agentId: 'host-owner', zodiacKey: 'owner-key', title: 'Owner · 群主' },
  { agentId: 'helper-a', title: 'Helper · 甲' },
  { agentId: 'helper-b', title: 'Helper · 乙' }
] as const

/** G0：群任务通用件在平台门面，不依赖任何产品角色表或发帖默认值。 */
describe('platform group protocol', () => {
  it('keeps host bot and receipt prefixes as platform protocol constants', () => {
    expect(GROUP_HOST_BOT).toBe('小道童一卦')
    expect(GROUP_REPLY_PREFIX).toBe('GROUP:')
  })

  it('takes the role list from the caller instead of importing a product role table', () => {
    expect(groupMemberNames({
      roles: ROLES,
      hostName: 'Host',
      ownerAgentId: 'host-owner',
      helperAgentIds: ['helper-a', 'helper-b']
    })).toEqual({
      names: ['Host', 'Owner · 群主', 'Helper · 甲', 'Helper · 乙'],
      missing: []
    })
    expect(groupMemberNames({
      roles: ROLES,
      ownerZodiacKey: 'owner-key',
      helperAgentIds: ['missing']
    })).toEqual({
      names: [GROUP_HOST_BOT, 'Owner · 群主'],
      missing: ['missing']
    })
  })

  it('builds group names with the caller prefix and clock policy', () => {
    const now = Date.parse('2026-12-11T14:15:00Z')
    expect(buildGroupName({ materialTitle: 'CPI 年率', now, namePrefix: '取证·' })).toBe('取证·年率')
    expect(buildGroupName({ materialTitle: '矿企抛售 75,941 枚 BTC', now, namePrefix: '发稿·', withClock: true }))
      .toMatch(/^发稿·矿企抛售.* \d{2}:\d{2}$/u)
    const first = buildGroupName({ materialTitle: '申猴 · 重点舆情', now, namePrefix: '发稿·', withClock: true, requestKey: 'k-a' })
    const second = buildGroupName({
      materialTitle: '申猴 · 重点舆情', now, namePrefix: '发稿·', withClock: true, requestKey: 'k-b',
      isTaken: (candidate) => candidate === first
    })
    expect(second.startsWith(first)).toBe(true)
    expect(nameFingerprint('k-b', 2)).toBe(second.slice(first.length + 1))
  })

  it('takes the legacy-name predicate from the caller when planning reuse', () => {
    const now = Date.parse('2026-12-11T14:15:00Z')
    const legacy = planGroupName({
      requestKey: 'k-legacy',
      materialTitle: '重点舆情',
      now,
      namePrefix: '发稿·',
      withClock: true,
      storedName: '一帖·old',
      isLegacyName: (name) => name.startsWith('一帖·')
    })
    expect(legacy.reuse).toBe(false)
    expect(legacy.legacySkipped).toBe(true)
    expect(legacy.name).not.toContain('一帖·')
    expect(planGroupName({
      requestKey: 'k-reuse', materialTitle: '重点舆情', now, namePrefix: '发稿·',
      storedName: '发稿·重点舆情 00:24', isLegacyName: (name) => name.startsWith('一帖·')
    })).toEqual({ name: '发稿·重点舆情 00:24', reuse: true, legacySkipped: false })
  })

  it('parses group, notice and dissolve receipts from whole lines only', () => {
    expect(parseGroupReply('好的\nGROUP:取证·CPI\n结束')).toBe('取证·CPI')
    expect(parseGroupReply('我会回 GROUP:取证·CPI 这样一行')).toBeNull()
    expect(parseGroupNoticeStatus('GROUP:g｜NOTICE:ok')).toEqual({ status: 'ok' })
    expect(parseGroupNoticeStatus('GROUP:g')).toEqual({ status: 'absent' })
    expect(parseDissolveReply('DISSOLVE:g')).toBe(true)
    expect(parseDissolveReply('已解散')).toBe(false)
    expect(buildDissolveRequestGoal('g')).toContain('DISSOLVE:g')
  })

  it('builds the create request with the notice supplied by the caller', () => {
    const goal = buildGroupRequestGoal('取证·CPI', ['甲', '乙'], '本群只做取证。')
    expect(goal).toContain('取证·CPI')
    expect(goal).toContain('本群只做取证。')
    expect(goal).toContain('GROUP:<群名>')
  })

  it('validates the notice soft limit and parses notice receipts', () => {
    expect(buildGroupNoticeRequestGoal('g', '公告', '第一句')).toContain('NOTICE:ok 第一句')
    expect(() => buildGroupNoticeRequestGoal('g', 'x'.repeat(1801), '第一句')).toThrow(/group-notice-too-long/u)
    expect(parseNoticeResult('NOTICE:ok 第一句', '第一句')).toBe('ok')
    expect(parseNoticeResult('NOTICE:setup-only', '第一句')).toBe('setup-only')
    expect(parseNoticeResult('NOTICE:fail:超长', '第一句')).toBe('fail')
  })

  it('keeps the stable short order id helper', () => {
    expect(shortOrderId('post-x')).toMatch(/^#[0-9A-Z]{4}$/u)
    expect(shortOrderId('post-x')).toBe(shortOrderId('post-x'))
  })

  it('keeps the 90s group create timeout and late-receipt probe behavior', async () => {
    expect(GROUP_CREATE_TIMEOUT_MS).toBe(90_000)
    const askOther = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 'ok', text: '正在建' })
      .mockResolvedValueOnce({ ok: true, status: 'ok', text: 'GROUP:发稿·测试｜NOTICE:ok' })
      .mockResolvedValueOnce({ ok: true, status: 'ok', text: 'NONE' })
    const result = await createGroupWithProbes({
      hostName: 'Host',
      goal: '建群',
      requestKey: 'g0-1',
      askOther,
      deadline: async (work) => ({ ok: true, value: await work }),
      overBudget: () => false,
      log: () => undefined
    })
    expect(result).toMatchObject({ name: '发稿·测试', late: true, notice: { status: 'ok' } })
    expect(askOther).toHaveBeenCalledTimes(2)

    const refused = await createGroupWithProbes({
      hostName: 'Host',
      goal: '建群',
      requestKey: 'g0-2',
      askOther: async () => ({ ok: true, status: 'ok', text: 'NONE' }),
      deadline: async (work) => ({ ok: true, value: await work }),
      overBudget: () => false,
      log: () => undefined
    })
    expect(refused.name).toBeUndefined()
  })
})

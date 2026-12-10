import { describe, expect, it } from 'vitest'

import { createOxDivisionMember, OX_DIVISION_GROUP_KEY, OX_DIVISION_LEAD_AGENT_ID } from '../../../../contracts/oxDivision'
import type { WorkLogListItem } from '../../../../service/intelligence/store/workLogReader'
import { splitHallRows } from './zodiacHallDivision'

const createdAt = '2026-12-10T00:00:00.000Z'

/**
 * 「丑牛事业部」的切分判据（用户 2026-12-10）：丑牛的一切只在组里，外层一条不留。
 *
 * 四条反向：丑牛动作留在外层、别人的动作进了组、同一行两处都出现、小弟没排序。
 */
const item = (over: Partial<WorkLogListItem> & Pick<WorkLogListItem, 'workKey' | 'actorKey'>): WorkLogListItem => ({
  seq: 1, revision: 1, moduleId: null, eventKind: 'ai-action', status: 'succeeded',
  titleKey: 'pages.intelligence.portal.dashboard.workLog.title.ox.aiAction', titleParams: {},
  occurredAt: '2026-12-10T08:00:00.000Z', recordedAt: '2026-12-10T08:00:00.000Z',
  bodyState: 'ok', detailRef: {}, ...over,
  workKey: over.workKey, actorKey: over.actorKey
})

describe('殿里的丑牛事业部切分', () => {
  it('takes every 丑牛 action into the division and leaves every other zodiac outside', () => {
    const ox = [
      item({ workKey: 'broadcast:a', actorKey: 'zodiac-ox', seq: 4 }),
      item({ workKey: 'run:b', actorKey: 'zodiac-ox', seq: 3 }),
      item({ workKey: 'web-backfill:c', actorKey: 'zodiac-ox', seq: 2 })
    ]
    const rabbit = item({ workKey: 'briefing:d', actorKey: 'zodiac-rabbit', seq: 1 })
    const split = splitHallRows([...ox, rabbit], [])
    expect(split.division.items.map((entry) => entry.workKey)).toEqual(['broadcast:a', 'run:b', 'web-backfill:c'])
    expect(split.outer.map((entry) => entry.workKey)).toEqual(['briefing:d'])
    // 同一行不许两处都出现：两边加起来正好是全量，且交集为空。
    expect([...split.division.items, ...split.outer]).toHaveLength(4)
    expect(split.outer.some((entry) => entry.actorKey === OX_DIVISION_LEAD_AGENT_ID)).toBe(false)
  })

  it('keeps a member whose group or lead is missing out of the division — no cross-group rows', () => {
    const good = createOxDivisionMember({ memberId: 'm-1', name: '取证员甲', duty: '补共识', createdAt })
    const wrongGroup = { ...good, memberId: 'm-2', groupKey: 'someone-else' as never }
    const wrongLead = { ...good, memberId: 'm-3', leadAgentId: 'zodiac-dragon' as never }
    const split = splitHallRows([], [good, wrongGroup, wrongLead])
    expect(split.division.members.map((member) => member.memberId)).toEqual(['m-1'])
  })

  it('sorts members working → idle → done, then by latest action, then by id', () => {
    const split = splitHallRows([], [
      createOxDivisionMember({ memberId: 'm-idle', name: '待命的小弟', duty: '等活', createdAt, status: 'idle' }),
      createOxDivisionMember({ memberId: 'm-done', name: '干完的小弟', duty: '收工', createdAt, status: 'done',
        lastActionAt: '2026-12-10T07:00:00.000Z' }),
      createOxDivisionMember({ memberId: 'm-work-old', name: '在干的小弟甲', duty: '补时刻', createdAt, status: 'working',
        lastActionAt: '2026-12-10T06:00:00.000Z' }),
      createOxDivisionMember({ memberId: 'm-work-new', name: '在干的小弟乙', duty: '补官网', createdAt, status: 'working',
        lastActionAt: '2026-12-10T09:00:00.000Z' })
    ])
    expect(split.division.members.map((member) => member.memberId)).toEqual([
      'm-work-new', 'm-work-old', 'm-idle', 'm-done'
    ])
  })

  it('把已归档的小弟挪进 archivedMembers，仍在组里看得到（改成删除即红）', () => {
    const active = createOxDivisionMember({ memberId: 'm-live', name: '在用的', duty: '补时刻', createdAt })
    const archived = createOxDivisionMember({ memberId: 'm-old', name: '归档的', duty: '补共识', createdAt,
      status: 'archived', archivedAt: '2026-12-10T01:00:00.000Z', lastActionAt: '2026-11-01T01:00:00.000Z' })
    const split = splitHallRows([], [archived, active])
    expect(split.division.members.map((member) => member.memberId)).toEqual(['m-live'])
    // 不删：归档的那条仍在组里（有自己的区），读者点开「已归档」还看得到。
    expect(split.division.archivedMembers.map((member) => member.memberId)).toEqual(['m-old'])
  })

  it('answers an empty division for no actions and no members — the container still exists', () => {
    const split = splitHallRows([], [])
    expect(split.division.leadAgentId).toBe(OX_DIVISION_LEAD_AGENT_ID)
    expect(split.division.items).toEqual([])
    expect(split.division.members).toEqual([])
    expect(split.outer).toEqual([])
  })

  it('fills group and lead on creation, and never lets the caller pick them', () => {
    const member = createOxDivisionMember({ memberId: ' m-1 ', name: ' 取证员 ', duty: ' 补共识 ', createdAt })
    expect(member).toMatchObject({
      memberId: 'm-1', name: '取证员', duty: '补共识', status: 'idle',
      groupKey: OX_DIVISION_GROUP_KEY, leadAgentId: OX_DIVISION_LEAD_AGENT_ID
    })
    // 没有身份/名字/职责的小弟归不了位：直接拒绝，不许写进外层当散账。
    expect(() => createOxDivisionMember({ memberId: ' ', name: 'x', duty: 'y', createdAt })).toThrow('ox-division-member-invalid')
    expect(() => createOxDivisionMember({ memberId: 'x', name: '', duty: 'y', createdAt })).toThrow('ox-division-member-invalid')
    expect(() => createOxDivisionMember({ memberId: 'x', name: 'y', duty: ' ', createdAt })).toThrow('ox-division-member-invalid')
    // 没建仓时刻的小弟同样不许进库：生命周期的 30 天归档要拿它当锚。
    expect(() => createOxDivisionMember({ memberId: 'x', name: 'y', duty: 'z', createdAt: ' ' })).toThrow('ox-division-member-invalid')
  })
})

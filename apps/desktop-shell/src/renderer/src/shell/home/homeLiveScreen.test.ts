/**
 * 首页真实模式构建器（§11.1.3）：席位/状态/记录/流程/终端/文案兜底的纯数据判据。
 */
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'
import { vi } from 'vitest'

import { workLogPolicy } from '@platform/agent-hall/contracts/workLog'
import { capabilityRegistryAgentRoster } from '@platform/agent-hall/contracts/capabilityRoster'
import { createWorkLogReader } from '@platform/agent-hall/read/workLogReader'

import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import type { WorkLogActorStatus } from '@platform/agent-hall/contracts/workLog'
import type { WorkLogListItem } from '@platform/agent-hall/read/workLogShapes'
import type { HallLine } from '@platform/agent-hall/runtime/hallStreamLog'

import { buildHomeLiveScreen, homeCopyRequestsOf } from './homeLiveScreen'

const T = '2026-12-17T10:00:00.000Z'
const title = (zh: string, en: string) => ({ 'zh-CN': zh, 'en-US': en })

const roster = [
  { agentId: 'lead-b', capabilityId: 'cap-b', role: 'lead' as const, title: title('乙', 'B'), order: 2 },
  { agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead' as const, title: title('甲', 'A'), roleTitle: title('行情观察台', 'Market watch'), color: 'sky', order: 1 },
  { agentId: 'deputy-a', capabilityId: 'cap-a', role: 'deputy' as const, ownerAgentId: 'lead-a', title: title('小甲', 'Deputy A'), order: 3 }
]
const declarations = [
  { actorKey: 'lead-a', enabled: true, payloadSchemaVersion: 1, eventKinds: ['work' as const], titleKeys: [], detailRef: [], payload: { fields: [] } },
  { actorKey: 'lead-b', enabled: false, payloadSchemaVersion: 1, eventKinds: [] as const, titleKeys: [], detailRef: [], payload: { fields: [] } }
]
const fixedRoles = [
  { agentId: 'channel-bot', seat: 'external' as const, title: title('祖师爷', 'Founder'), color: 'bronze' },
  { agentId: 'chief', seat: 'coordinator' as const, title: title('小道童', 'Chief'), color: 'aqua' }
]
const projection: AgentHallProjection = {
  roster, fixedRoles, declarations, duty: { today: 5, lastAt: T, failed: 1 }
}

function statusOf(actorKey: string, over: Partial<WorkLogActorStatus> = {}): WorkLogActorStatus {
  return { actorKey, lastOccurredAt: null, running: 0, todayCount: 0, lastReport: null, ...over }
}

function itemOf(seq: number, actorKey: string, over: Partial<WorkLogListItem> = {}): WorkLogListItem {
  return {
    seq, workKey: `w:${seq}`, revision: 1, actorKey, moduleId: null, eventKind: 'work', status: 'succeeded',
    titleKey: 'title.key', titleParams: { object: '对象' }, occurredAt: T, recordedAt: T,
    bodyState: 'ok', detailRef: {}, ...over
  }
}

const lines: readonly HallLine[] = [
  { seq: 1, at: T, text: 'line-1', roleColor: 'sky' },
  { seq: 2, at: T, text: 'line-2', routine: true }
]

describe('首页真实数据构建', () => {
  it('岗位角色从名册带出 capabilityId（首页据此打开能力隐藏页）；固定席位没有', () => {
    const screen = buildHomeLiveScreen({
      language: 'zh-CN',
      timeZone: 'UTC',
      projection,
      statuses: [],
      items: [],
      lines: [],
      copyTexts: []
    })
    expect(screen.roles.find((role) => role.id === 'lead-a')?.capabilityId).toBe('cap-a')
    expect(screen.roles.find((role) => role.id === 'lead-b')?.capabilityId).toBe('cap-b')
    expect(screen.roles.find((role) => role.id === 'chief')?.capabilityId).toBeUndefined()
    expect(screen.roles.find((role) => role.id === 'channel-bot')?.capabilityId).toBeUndefined()
  })

  it('小弟任务卡按 leadOf 归到老大：actor 用老大，动作/标题/摘要/状态/tok 不变；全部仍全；无归属不猜不丢', () => {
    const items = [
      itemOf(1, 'deputy-a', {
        titleParams: { object: '标题甲' },
        summary: '摘要甲',
        tokens: { input: 100, output: 20 }
      }),
      itemOf(2, 'lead-b', { titleParams: { object: '标题乙' } }),
      itemOf(3, 'stranger', { titleParams: { object: '标题丙' } })
    ]
    const screen = buildHomeLiveScreen({
      language: 'zh-CN',
      timeZone: 'UTC',
      projection,
      statuses: [],
      items,
      lines: [],
      copyTexts: new Array(homeCopyRequestsOf(items).length).fill(null)
    })
    expect(screen.tasks).toHaveLength(3)
    const deputyTask = screen.tasks.find((task) => task.id === 'w:1')!
    expect(deputyTask.actorId).toBe('lead-a')
    expect(deputyTask.actorName).toBe('甲 · 行情观察台')
    expect(deputyTask.title).toBe('标题甲')
    expect(deputyTask.note).toBe('摘要甲')
    expect(deputyTask.tokenLabel).toBe('120 tok')
    expect(deputyTask.badge).toBe('已完成')
    // 无归属：保留真实 actor，不猜主人、不丢行。
    const stranger = screen.tasks.find((task) => task.id === 'w:3')!
    expect(stranger.actorId).toBe('stranger')
    expect(stranger.actorName).toBe('未知角色')
  })

  it('流转线按 leadOf 归到老大后再判角色/画边', () => {
    const items = [
      itemOf(1, 'deputy-a', { handoffTo: 'lead-b' })
    ]
    const screen = buildHomeLiveScreen({
      language: 'zh-CN',
      timeZone: 'UTC',
      projection,
      statuses: [],
      items,
      lines: [],
      copyTexts: new Array(homeCopyRequestsOf(items).length).fill(null)
    })
    expect(screen.flows).toEqual([
      expect.objectContaining({ kind: 'handoff', from: 'lead-a', to: 'lead-b' })
    ])
  })

  it('记录取名走名字表；岗位格跟随现行注册表（名册已含十二生肖 lead）', () => {
    const registryRoles = capabilityRegistryAgentRoster.list().map((agent) => ({
      agentId: agent.agentId,
      capabilityId: agent.capabilityId,
      role: agent.role,
      ...(agent.ownerAgentId === undefined ? {} : { ownerAgentId: agent.ownerAgentId }),
      title: agent.title,
      ...(agent.roleTitle === undefined ? {} : { roleTitle: agent.roleTitle }),
      ...(agent.color === undefined ? {} : { color: agent.color }),
      order: agent.order
    }))
    const withDirectory: AgentHallProjection = {
      roster: registryRoles,
      directory: [{
        agentId: 'zodiac-rat',
        title: title('子鼠', 'Rat'),
        roleTitle: title('行情观察台', 'Market watch'),
        color: 'sky'
      }],
      fixedRoles,
      declarations: [],
      duty: null
    }
    const screen = buildHomeLiveScreen({
      language: 'zh-CN',
      timeZone: 'UTC',
      projection: withDirectory,
      statuses: [],
      items: [itemOf(1, 'zodiac-rat')],
      lines: [],
      copyTexts: [null]
    })
    expect(screen.tasks[0]?.actorName).toBe('子鼠 · 行情观察台')
    expect(screen.tasks[0]?.actorName).not.toBe('未知角色')
    // 岗位格仍只来自注册表 lead（数量跟随注册表），没有被子鼠撑成额外一格。
    const registryLeadIds = registryRoles.filter((role) => role.role === 'lead').map((role) => role.agentId)
    expect(screen.roles.filter((role) => role.kind === 'member').map((role) => role.id))
      .toEqual(registryLeadIds)
    // 十二生肖 lead 现在就在注册表里：子鼠出现在岗位格是注册表的真实结果，不是名字表把它撑出来的。
    expect(screen.roles.map((role) => role.id)).toContain('zodiac-rat')
  })

  it('没有任何可见任务但隐藏的固定角色行存在时为面板级说明；隐藏前后用量与连线一致', () => {
    const emptyWithHidden = buildHomeLiveScreen({
      language: 'zh-CN',
      timeZone: 'UTC',
      projection,
      statuses: [],
      items: [],
      lines: [],
      hiddenFixedRoleCount: 2,
      copyTexts: []
    })
    expect(emptyWithHidden.tasksHiddenFixedRoles).toBe(true)
    // 确实没有任何记录（固定角色行数 0）→ 不挂这句，保持原空态。
    const trulyEmpty = buildHomeLiveScreen({
      language: 'zh-CN',
      timeZone: 'UTC',
      projection,
      statuses: [],
      items: [],
      lines: [],
      hiddenFixedRoleCount: 0,
      copyTexts: []
    })
    expect(trulyEmpty.tasksHiddenFixedRoles).toBeUndefined()

    const now = new Date().toISOString()
    const visible = [
      itemOf(1, 'lead-a', { occurredAt: now, tokens: { input: 100, output: 50 }, handoffTo: 'lead-b' })
    ]
    // 固定角色夹具故意带 handoff：隐藏前后连线数必须不变（用例不能空转）。
    const fixedHidden = [
      itemOf(2, 'chief', { occurredAt: now, payload: { target: '乙' }, tokens: { input: 1200, output: 300 }, handoffTo: 'lead-b' }),
      itemOf(3, 'channel-bot', { occurredAt: now, payload: { reason: 'x' }, tokens: { input: 400, output: 100 }, acceptedFrom: 'lead-a' })
    ]
    const visibleOnly = buildHomeLiveScreen({
      language: 'zh-CN', timeZone: 'UTC', projection, statuses: [], items: visible, lines: [],
      hiddenFixedRoleCount: 0,
      copyTexts: new Array(homeCopyRequestsOf(visible).length).fill(null)
    })
    const beforeHiding = buildHomeLiveScreen({
      language: 'zh-CN', timeZone: 'UTC', projection, statuses: [], items: [...visible, ...fixedHidden], lines: [],
      hiddenFixedRoleCount: 0,
      copyTexts: new Array(homeCopyRequestsOf([...visible, ...fixedHidden]).length).fill(null)
    })
    const afterHiding = buildHomeLiveScreen({
      language: 'zh-CN', timeZone: 'UTC', projection, statuses: [], items: visible, hiddenFixedRoleItems: fixedHidden, lines: [],
      hiddenFixedRoleCount: 2,
      copyTexts: new Array(homeCopyRequestsOf([...visible, ...fixedHidden]).length).fill(null)
    })
    expect(afterHiding.flows).toEqual(beforeHiding.flows)
    // 非空转：固定角色的 handoff 确实计入连线（不等于只看可见行）。
    expect(afterHiding.flows).not.toEqual(visibleOnly.flows)
    expect(afterHiding.tasks.map((task) => task.id)).toEqual(visible.map((item) => item.workKey))
    // 面板里已有可见任务时不显示面板级说明。
    expect(afterHiding.tasksHiddenFixedRoles).toBeUndefined()
    expect(beforeHiding.tasksHiddenFixedRoles).toBeUndefined()
  })

  it('走读口③：经 list({reportableOnly:true}) 隐藏固定角色行后，连线与隐藏前一致', () => {
    const db = new DatabaseSync(':memory:')
    const table = workLogPolicy.table
    db.exec(`create table ${table} (
      seq integer primary key autoincrement,
      work_key text not null,
      revision integer not null,
      event_kind text not null,
      status text not null,
      actor_key text not null,
      title_key text not null,
      title_params_json text not null,
      occurred_at text not null,
      recorded_at text not null,
      detail_ref_json text not null,
      payload_json text not null,
      trigger_rule_id text,
      handoff_to text,
      accepted_from text
    )`)
    const now = new Date().toISOString()
    const insert = db.prepare(`insert into ${table}
      (work_key, revision, event_kind, status, actor_key, title_key, title_params_json,
       occurred_at, recorded_at, detail_ref_json, payload_json, trigger_rule_id, handoff_to, accepted_from)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    insert.run('run:visible', 1, 'work', 'succeeded', 'lead-a', 'title.key', JSON.stringify({ object: '对象' }), now, now, '{}', JSON.stringify({ tokens: { input: 100, output: 50 } }), null, 'lead-b', null)
    insert.run('chief:dispatch:1', 1, 'work', 'succeeded', 'chief', 'workLog.hall.chiefDispatch', JSON.stringify({ target: '乙' }), now, now, '{}', JSON.stringify({ target: '乙', tokens: { input: 1200, output: 300 } }), null, 'lead-b', null)
    insert.run('channel:reply:1', 1, 'work', 'succeeded', 'channel-bot', 'workLog.hall.channelReply', '{}', now, now, '{}', JSON.stringify({ tokens: { input: 400, output: 100 } }), null, null, 'lead-a')
    // skipped 已被 SQL 状态过滤排除，不应计数或进入 hidden items。
    insert.run('chief:skipped:1', 1, 'work', 'skipped', 'chief', 'workLog.hall.chiefDispatch', JSON.stringify({ target: '丙' }), now, now, '{}', '{}', null, null, null)
    const reader = createWorkLogReader(db, { leadActorKeys: ['lead-a', 'lead-b'] })
    const page = reader.list({ reportableOnly: true, limit: 10 })
    expect(page.items.map((item) => item.workKey)).toEqual(['run:visible'])
    expect(page.hiddenFixedRoleCount).toBe(2)
    expect(page.hiddenFixedRoleItems?.map((item) => item.workKey).sort()).toEqual(['channel:reply:1', 'chief:dispatch:1'])

    const allItems = [...page.items, ...(page.hiddenFixedRoleItems ?? [])]
    const before = buildHomeLiveScreen({
      language: 'zh-CN', timeZone: 'UTC', projection, statuses: [], items: allItems, lines: [],
      hiddenFixedRoleCount: 0,
      copyTexts: new Array(homeCopyRequestsOf(allItems).length).fill(null)
    })
    const after = buildHomeLiveScreen({
      language: 'zh-CN', timeZone: 'UTC', projection, statuses: [], items: page.items,
      hiddenFixedRoleItems: page.hiddenFixedRoleItems, lines: [],
      hiddenFixedRoleCount: page.hiddenFixedRoleCount ?? 0,
      copyTexts: new Array(homeCopyRequestsOf(allItems).length).fill(null)
    })
    const visibleOnly = buildHomeLiveScreen({
      language: 'zh-CN', timeZone: 'UTC', projection, statuses: [], items: page.items, lines: [],
      hiddenFixedRoleCount: 0,
      copyTexts: new Array(homeCopyRequestsOf(page.items).length).fill(null)
    })
    expect(after.flows).toEqual(before.flows)
    expect(after.flows).not.toEqual(visibleOnly.flows)
    expect(after.tasks.map((task) => task.id)).toEqual(['run:visible'])
    db.close()
  })

  it('席位 = coordinator + external + 名册 lead（按 order）；缺席不画；状态按 statusSummary+enabled 推出', () => {
    const screen = buildHomeLiveScreen({
      language: 'zh-CN',
      timeZone: 'UTC',
      projection,
      statuses: [
        statusOf('lead-a', { running: 1 }),
        statusOf('lead-b', { todayCount: 2 })
      ],
      items: [],
      lines: [],
      copyTexts: []
    })
    expect(screen.roles.map((role) => [role.id, role.kind, role.name, role.roleTitle, role.status, role.ordinal])).toEqual([
      ['chief', 'lead', '小道童', 'Chief Bot · 调配中枢', 'idle', undefined],
      ['channel-bot', 'external', '祖师爷', '对外频道对接', 'idle', undefined],
      ['lead-a', 'member', '甲', '行情观察台', 'active', '01'],
      ['lead-b', 'member', '乙', '', 'offline', '02']
    ])
    // 身份色读固定角色自己的 color，不猜 seat；14 色值来自 actorColors 唯一出处。
    expect(screen.roles.map((role) => [role.id, role.accent])).toEqual([
      ['chief', '#3dfff0'],
      ['channel-bot', '#d4a24a'],
      ['lead-a', '#0ea5e9'],
      ['lead-b', '#7e86a8']
    ])
    // 真实模式不画进度条（不编数字）。
    expect(screen.roles.every((role) => role.usagePercent === undefined)).toBe(true)
    expect(screen.floats).toBeUndefined()
    expect(screen.externalLinks).toBeUndefined()
    // 缺席就不画：去掉 fixedRoles 后只有名册 lead。
    const noFixed = buildHomeLiveScreen({
      language: 'zh-CN',
      projection: { ...projection, fixedRoles: [] },
      statuses: [],
      items: [],
      lines: [],
      copyTexts: []
    })
    expect(noFixed.roles.map((role) => role.id)).toEqual(['lead-a', 'lead-b'])
  })

  it('没有产出的角色显示待命（idle），不会被画成进行中；未启用仍是未启用', () => {
    const screen = buildHomeLiveScreen({
      language: 'zh-CN',
      projection,
      statuses: [statusOf('lead-a', { todayCount: 1 })],
      items: [],
      lines: [],
      copyTexts: []
    })
    const byId = new Map(screen.roles.map((role) => [role.id, role]))
    // chief / channel-bot 没有 statusSummary 行：渲染层文案是「待命」，不是「进行中」。
    expect(byId.get('chief')?.status).toBe('idle')
    expect(byId.get('channel-bot')?.status).toBe('idle')
    // 今日有产出 → 已完成；声明 enabled:false → 未启用（即使有今日产出也不改）。
    expect(byId.get('lead-a')?.status).toBe('done')
    expect(byId.get('lead-b')?.status).toBe('offline')
  })

  it('标题复用 nav.home；值班条有数画数、duty=null 给兜底句不编数', () => {
    const screen = buildHomeLiveScreen({
      language: 'zh-CN',
      timeZone: 'UTC',
      projection,
      statuses: [statusOf('lead-a', { running: 1 })],
      items: [],
      lines,
      copyTexts: []
    })
    expect(screen.title).toBe('生肖殿')
    expect(screen.duty.label).toBe('值班')
    expect(screen.duty.facts).toEqual(['今日 5 条', '最近 10:00', '失败 1 条'])
    expect(screen.terminalIntro).toEqual([
      { text: 'line-1', time: '12-17 10:00', roleColor: 'sky' },
      { text: 'line-2', time: '12-17 10:00', routine: true }
    ])
    const noDuty = buildHomeLiveScreen({
      language: 'zh-CN',
      projection: { ...projection, duty: null },
      statuses: [],
      items: [],
      lines: [],
      copyTexts: []
    })
    expect(noDuty.duty).toEqual({ label: '值班数据读不到', facts: [] })
  })


  it('记录：文案解不出退状态词、不印键名；任务卡 actor 归老大；时刻/分组按读者时区；用量/对象/摘要按数据上屏', () => {
    const items = [
      itemOf(2, 'lead-a', { titleKey: 'title.key', statusChip: { labelKey: 'chip.key', tone: 'ok' } }),
      itemOf(1, 'deputy-a', { titleKey: 'deputy.key', statusChip: { labelKey: 'chip.key', tone: 'ok' }, status: 'failed', tokens: { input: 900, output: 100 } })
    ]
    const requests = homeCopyRequestsOf(items)
    expect(requests.map((request) => request.key)).toEqual(['title.key', 'chip.key', 'deputy.key', 'chip.key'])
    const screen = buildHomeLiveScreen({
      language: 'zh-CN',
      timeZone: 'UTC',
      projection,
      statuses: [],
      items,
      lines: [],
      copyTexts: ['查行情', '已完成', null, null]
    })
    // 顺序按发生时刻倒序（同刻按 seq 倒序）：deputy 行（seq 1）在后。
    expect(screen.tasks.map((task) => task.id)).toEqual(['w:2', 'w:1'])
    expect(screen.tasks[0]).toMatchObject({
      actorName: '甲 · 行情观察台',
      actorId: 'lead-a',
      job: '查行情',
      badge: '已完成',
      day: '2026-12-17',
      time: '10:00',
      title: '对象',
      tone: 'default'
    })
    // 文案为空 → 退该行状态词，绝不印键名。
    expect(screen.tasks[1]!.job).toBe('失败')
    expect(screen.tasks[1]!.badge).toBe('失败')
    expect(screen.tasks[1]!.actorName).toBe('甲 · 行情观察台')
    expect(screen.tasks[1]!.tone).toBe('fail')
    expect(screen.tasks[1]!.tokenLabel).toBe('1.00k tok')
    expect(JSON.stringify(screen.tasks)).not.toContain('title.key')
    expect(JSON.stringify(screen.tasks)).not.toContain('chip.key')
  })

  it('流程只从 handoff/acceptedFrom 推导，过 leadOf 后两端都在已加载席位才画边（同老大内部/未加载席位不画）', () => {
    const items = [
      itemOf(1, 'lead-a', { workKey: 'w:handoff', handoffTo: 'lead-b', occurredAt: '2026-12-17T09:00:00.000Z' }),
      itemOf(2, 'lead-a', { workKey: 'w:to-deputy', payload: { to: 'deputy-a' }, occurredAt: '2026-12-17T09:01:00.000Z' }),
      itemOf(3, 'lead-b', { workKey: 'w:accept', acceptedFrom: 'lead-a', payload: { acceptedFrom: 'lead-a' }, occurredAt: '2026-12-17T09:02:00.000Z' }),
      itemOf(4, 'lead-a', { workKey: 'w:to-unknown', payload: { to: 'nobody' }, occurredAt: '2026-12-17T09:03:00.000Z' })
    ]
    const screen = buildHomeLiveScreen({
      language: 'zh-CN',
      projection,
      statuses: [],
      items,
      lines: [],
      copyTexts: new Array(homeCopyRequestsOf(items).length).fill(null)
    })
    expect(screen.flows.map((flow) => [flow.kind, flow.from, flow.to])).toEqual([
      ['handoff', 'lead-a', 'lead-b'],
      ['handoff', 'lead-a', 'lead-b']
    ])
  })

  it('同一老大内部的交接不画流转线', () => {
    const items = [
      itemOf(1, 'lead-a', { workKey: 'w:lead-to-deputy', handoffTo: 'deputy-a' }),
      itemOf(2, 'deputy-a', { workKey: 'w:deputy-to-lead', handoffTo: 'lead-a' }),
      itemOf(3, 'deputy-a', { workKey: 'w:accept-lead', acceptedFrom: 'lead-a' })
    ]
    const screen = buildHomeLiveScreen({
      language: 'zh-CN',
      projection,
      statuses: [],
      items,
      lines: [],
      copyTexts: new Array(homeCopyRequestsOf(items).length).fill(null)
    })
    expect(screen.flows).toEqual([])
  })

  it('空数据：无席位、无记录、无流水 → 空数组（页面画空态），不编占位', () => {
    const screen = buildHomeLiveScreen({
      language: 'en-US',
      projection: { roster: [], fixedRoles: [], declarations: [], duty: null },
      statuses: [],
      items: [],
      lines: [],
      copyTexts: []
    })
    expect(screen.roles).toEqual([])
    expect(screen.tasks).toEqual([])
    expect(screen.flows).toEqual([])
    expect(screen.terminalIntro).toEqual([])
    expect(screen.title).toBe('Zodiac Hall')
    expect(screen.terminalTitle).toBe('zsh · ~/zodiac-bus · last 24 hours')
  })

  it('座位超过 14：构建器显式截断到 14 并记诊断（第 15 个不静默丢）', () => {
    const manyLeads = Array.from({ length: 13 }, (_, index) => ({
      agentId: `lead-${index + 1}`,
      capabilityId: `cap-${index + 1}`,
      role: 'lead' as const,
      title: title(`岗位${index + 1}`, `Role ${index + 1}`),
      order: index + 1
    }))
    const projection15: AgentHallProjection = {
      roster: manyLeads,
      fixedRoles: [
        { agentId: 'chief', seat: 'coordinator', title: title('小道童', 'Chief') },
        { agentId: 'channel-bot', seat: 'external', title: title('祖师爷', 'Founder') }
      ],
      declarations: [],
      duty: null
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const screen = buildHomeLiveScreen({
        language: 'zh-CN',
        projection: projection15,
        statuses: [],
        items: [],
        lines: [],
        copyTexts: []
      })
      expect(screen.roles).toHaveLength(14)
      expect(screen.roles.map((role) => role.id)).not.toContain('lead-13')
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0]?.[1]).toEqual({ total: 15, kept: 14, dropped: ['lead-13'] })
    } finally {
      warn.mockRestore()
    }
  })
})

describe('首页真实模式终端行：角色色/采集/分段原样带出', () => {
  it('HallLine 的 roleColor/routine/parts 原样投影给终端；不重排不改字', () => {
    const screen = buildHomeLiveScreen({
      language: 'zh-CN',
      timeZone: 'UTC',
      projection,
      statuses: [],
      items: [],
      lines: [
        {
          seq: 1, at: T, text: '申猴 · 定时采集 · 失败 · 原因', routine: true,
          parts: [{ kind: 'result', text: '申猴 · 定时采集 · ' }, { kind: 'failure', text: '失败' }, { kind: 'result', text: ' · 原因' }]
        },
        {
          seq: 2, at: T, text: '巳蛇 · 写帖', roleColor: 'green',
          parts: [{ kind: 'title', text: '巳蛇 · 写帖' }]
        },
        {
          seq: 3, at: T, text: '白尾 · 新闻分析 · 已拒收 · 事件已过时效', wrap: true,
          parts: [{ kind: 'title', text: '白尾 · 新闻分析' }, { kind: 'result', text: ' · 已拒收 · 事件已过时效' }]
        }
      ],
      copyTexts: []
    })
    expect(screen.terminalIntro).toEqual([
      {
        text: '申猴 · 定时采集 · 失败 · 原因', time: '12-17 10:00', routine: true,
        parts: [{ kind: 'result', text: '申猴 · 定时采集 · ' }, { kind: 'failure', text: '失败' }, { kind: 'result', text: ' · 原因' }]
      },
      { text: '巳蛇 · 写帖', time: '12-17 10:00', roleColor: 'green', parts: [{ kind: 'title', text: '巳蛇 · 写帖' }] },
      {
        text: '白尾 · 新闻分析 · 已拒收 · 事件已过时效', time: '12-17 10:00', wrap: true,
        parts: [{ kind: 'title', text: '白尾 · 新闻分析' }, { kind: 'result', text: ' · 已拒收 · 事件已过时效' }]
      }
    ])
  })
})

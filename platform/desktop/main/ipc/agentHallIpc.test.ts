/**
 * B1 平台 IPC（`agentHall.*`）：handler 只转发装配期注册的端口；未注册明确说 unavailable；
 * list/detail 带出产品账给的通用 `statusChip` / `statusConflict`；投影走名册/声明/duty。
 */
import type { IpcMain } from 'electron'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { beforeEach, describe, expect, it } from 'vitest'

import { registerActorDeclarations, resetActorDeclarationsForTests } from '../../../agent-hall/contracts/actorDeclarations'
import { resetAgentHallDutyPortForTests } from '../../../agent-hall/contracts/projection'
import {
  currentAgentHallReadPorts,
  registerAgentHallReadPorts,
  resetAgentHallReadPortsForTests
} from '../../../agent-hall/contracts/readPorts'
import { registerAgentRoster, resetAgentRosterForTests } from '../../../agent-hall/contracts/rosterRegistry'
import {
  registerAgentHallCopyPort,
  resetAgentHallCopyPortForTests
} from '../../../agent-hall/contracts/copy'
import {
  registerHallRecordVerdictPort,
  resetHallRecordVerdictPortForTests
} from '../../../agent-hall/contracts/verdict'
import type { WorkLogDetail, WorkLogPage } from '../../../agent-hall/read/workLogShapes'
import { appendHallLine, configureHallStreamLog, resetHallStreamForTests } from '../../../agent-hall/runtime/hallStreamLog'
import { IpcChannels } from '../../ipc/channels'
import { registerAgentHallIpc } from './agentHallIpc'

type Handler = (event: unknown, payload?: unknown) => unknown

function installIpc(deps?: Parameters<typeof registerAgentHallIpc>[1]): Map<string, Handler> {
  const handlers = new Map<string, Handler>()
  registerAgentHallIpc(
    { handle: (channel: string, handler: Handler) => { handlers.set(channel, handler) } } as unknown as IpcMain,
    deps
  )
  return handlers
}

const item = {
  seq: 1,
  workKey: 'run:1',
  revision: 1,
  actorKey: 'lead-a',
  moduleId: null,
  eventKind: 'work' as const,
  status: 'succeeded' as const,
  titleKey: 'title.key',
  titleParams: {},
  occurredAt: '2026-12-17T10:00:00.000Z',
  recordedAt: '2026-12-17T10:00:00.000Z',
  bodyState: 'ok' as const,
  detailRef: {}
}

const page: WorkLogPage = { items: [item], nextAfterSeq: 1, nextBeforeSeq: null, oldestSeq: 1, hasMore: false, cursorExpired: false }
const detail: WorkLogDetail = { workKey: 'run:1', items: [item], bodyState: 'ok' }

beforeEach(() => {
  resetAgentHallReadPortsForTests()
  resetHallRecordVerdictPortForTests()
  resetAgentRosterForTests()
  resetAgentHallDutyPortForTests()
  resetActorDeclarationsForTests()
  resetHallStreamForTests()
  resetAgentHallCopyPortForTests()
})

describe('agentHall.* 平台通道', () => {
  it('未注册读口：list/detail/statusSummary/activity/completeness 一律 unavailable（不猜库）', async () => {
    const handlers = installIpc()
    const list = handlers.get(IpcChannels.agentHallList)!
    const detailHandler = handlers.get(IpcChannels.agentHallDetail)!
    expect(list({}, undefined)).toEqual({ state: 'unavailable', reasonCode: 'agent-hall-read-unconfigured' })
    expect(detailHandler({}, { workKey: 'run:1' })).toEqual({ state: 'unavailable', reasonCode: 'agent-hall-read-unconfigured' })
    expect(handlers.get(IpcChannels.agentHallStatusSummary)!({})).toEqual({ state: 'unavailable', reasonCode: 'agent-hall-read-unconfigured' })
    expect(handlers.get(IpcChannels.agentHallActivity)!({})).toEqual({ state: 'unavailable', reasonCode: 'agent-hall-read-unconfigured' })
    expect(handlers.get(IpcChannels.agentHallCompleteness)!({}, undefined)).toEqual({ state: 'unavailable', reasonCode: 'agent-hall-read-unconfigured' })
  })

  it('stream：初始最近 100 条并带分页游标；空缓冲也是 available + 空数组', () => {
    const handlers = installIpc()
    const stream = handlers.get(IpcChannels.agentHallStream)!
    expect(stream({})).toEqual({
      state: 'available', lines: [], nextBeforeSeq: null, nextAfterSeq: null,
      hasMoreBefore: false, hasMoreAfter: false
    })
    appendHallLine({ text: 'line-1' })
    expect(stream({})).toEqual({
      state: 'available',
      lines: [expect.objectContaining({ seq: 1, text: 'line-1' })],
      nextBeforeSeq: null, nextAfterSeq: null, hasMoreBefore: false, hasMoreAfter: false
    })
  })

  it('stream：beforeSeq 向前翻页；非法请求 rejected；读失败 unavailable（与空分开）', () => {
    const handlers = installIpc()
    const stream = handlers.get(IpcChannels.agentHallStream)!
    for (let index = 1; index <= 150; index += 1) appendHallLine({ text: `line-${index}` })
    const first = stream({}) as { lines: Array<{ seq: number }>; nextBeforeSeq: number | null; hasMoreBefore: boolean }
    expect(first.lines).toHaveLength(100)
    expect(first.lines[0]!.seq).toBe(51)
    expect(first.nextBeforeSeq).toBe(51)
    expect(first.hasMoreBefore).toBe(true)
    const older = stream({}, { beforeSeq: 51 }) as { lines: Array<{ seq: number }>; hasMoreBefore: boolean }
    expect(older.lines[0]!.seq).toBe(1)
    expect(older.lines).toHaveLength(50)
    expect(older.hasMoreBefore).toBe(false)
    expect(stream({}, { beforeSeq: 'bad' })).toEqual({ state: 'rejected', reasonCode: 'request-invalid' })
    expect(stream({}, { beforeSeq: 1, afterSeq: 1 })).toEqual({ state: 'rejected', reasonCode: 'request-invalid' })

    resetHallStreamForTests()
    const dir = join(tmpdir(), `hall-stream-ipc-${Date.now()}`)
    mkdirSync(dir, { recursive: true })
    configureHallStreamLog({ filePath: dir, log: () => undefined })
    // 目录路径不可读：read 抛错 → IPC 返回 unavailable，不伪装成空数组。
    const unreadable = stream({})
    expect(unreadable).toMatchObject({ state: 'unavailable', reasonCode: 'agent-hall-stream-unreadable' })
  })

  it('copy：端口未注册 unavailable（首页据此不印键名）；注册后批量解析、解不出 null；坏请求 rejected', () => {
    const handlers = installIpc()
    const copy = handlers.get(IpcChannels.agentHallCopy)!
    expect(copy({}, { language: 'zh-CN', requests: [{ key: 'k' }] })).toEqual({
      state: 'unavailable',
      reasonCode: 'agent-hall-copy-unconfigured'
    })
    expect(copy({}, { language: 'xx', requests: [] })).toEqual({ state: 'rejected', reasonCode: 'request-invalid' })
    registerAgentHallCopyPort({
      resolve: (_language, key) => (key === 'title.key' ? '标题' : key === 'echo' ? 'echo' : null)
    })
    expect(copy({}, { language: 'zh-CN', requests: [{ key: 'title.key' }, { key: 'echo' }, { key: 'none' }] })).toEqual({
      state: 'available',
      texts: ['标题', null, null]
    })
  })

  it('注册一次后只转发：list/detail 带出 verdict 的通用 statusChip / statusConflict', () => {
    registerAgentHallReadPorts({
      list: () => page,
      detail: () => detail,
      statusSummary: () => [],
      completeness: () => ({ cutoff: '2026-12-11T09:00:48.000Z', historical: 0, byActor: [] }),
      activity: () => undefined
    })
    expect(() => registerAgentHallReadPorts(currentAgentHallReadPorts()!)).toThrow(/already registered/u)
    registerHallRecordVerdictPort({
      verdictOf: (workKey) => (workKey === 'run:1' ? {
        conclusion: { labelKey: 'chip.ok', tone: 'ok' },
        conflict: { labelKey: 'chip.conflict', tone: 'warn' },
        statusLine: { prefixLabelKey: 'line.prefix', detailLabelKey: 'line.detail' }
      } : undefined)
    })
    const handlers = installIpc()
    const listResult = handlers.get(IpcChannels.agentHallList)!({}, { reportableOnly: true }) as { state: string; page: WorkLogPage }
    expect(listResult.state).toBe('available')
    expect(listResult.page.items[0]!.statusChip).toEqual({ labelKey: 'chip.ok', tone: 'ok' })
    expect(listResult.page.items[0]!.statusConflict).toEqual({ labelKey: 'chip.conflict', tone: 'warn' })
    expect(listResult.page.items[0]!.statusLine).toEqual({ prefixLabelKey: 'line.prefix', detailLabelKey: 'line.detail' })
    const detailResult = handlers.get(IpcChannels.agentHallDetail)!({}, { workKey: 'run:1' }) as { state: string; detail: WorkLogDetail }
    expect(detailResult.detail.statusChip).toEqual({ labelKey: 'chip.ok', tone: 'ok' })
    expect(detailResult.detail.statusConflict).toEqual({ labelKey: 'chip.conflict', tone: 'warn' })
    expect(detailResult.detail.statusLine).toEqual({ prefixLabelKey: 'line.prefix', detailLabelKey: 'line.detail' })
  })

  it('两个游标都给算非法（不猜方向）；坏形状 rejected', () => {
    registerAgentHallReadPorts({
      list: () => page,
      detail: () => detail,
      statusSummary: () => [],
      completeness: () => ({ cutoff: 'x', historical: 0, byActor: [] }),
      activity: () => undefined
    })
    const handlers = installIpc()
    expect(handlers.get(IpcChannels.agentHallList)!({}, { afterSeq: 1, beforeSeq: 5 })).toEqual({ state: 'rejected', reasonCode: 'cursor-conflict' })
    expect(handlers.get(IpcChannels.agentHallList)!({}, 'nope')).toEqual({ state: 'rejected', reasonCode: 'request-invalid' })
    expect(handlers.get(IpcChannels.agentHallDetail)!({}, {})).toEqual({ state: 'rejected', reasonCode: 'request-invalid' })
  })

  it('projection：假名册 + 声明 + duty（无头像 URL）', () => {
    registerAgentRoster({
      list: () => [
        { agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead', title: { 'zh-CN': '甲', 'en-US': 'A' }, order: 1 }
      ]
    })
    registerActorDeclarations([
      {
        actorKey: 'lead-a',
        enabled: true,
        payloadSchemaVersion: 1,
        payload: { fields: [] },
        writePoints: [],
        eventKinds: ['work'],
        titleKeys: [],
        detailRef: [],
        explicitlyExcluded: 'x'
      }
    ])
    const handlers = installIpc()
    const result = handlers.get(IpcChannels.agentHallProjection)!({}) as {
      state: string
      projection: { roster: Array<Record<string, unknown>>; fixedRoles: Array<Record<string, unknown>>; declarations: unknown[]; duty: unknown }
    }
    expect(result.state).toBe('available')
    expect(result.projection.roster).toHaveLength(1)
    expect('avatarUrl' in result.projection.roster[0]!).toBe(false)
    expect(result.projection.declarations.map((entry) => (entry as { actorKey: string }).actorKey))
      .toEqual(['lead-a', 'chief', 'channel-bot'])
    expect(result.projection.fixedRoles.map((role) => [role.agentId, role.seat])).toEqual([['chief', 'coordinator'], ['channel-bot', 'external']])
    expect(result.projection.duty).toBeNull()
  })
})

describe('agentHall.dshDailyUsage 平台通道', () => {
  it('转发注入的读口；未注入时非法请求 rejected、空 days 直接 available（不读库）', async () => {
    const injected = installIpc({
      dshDailyUsage: async () => ({ state: 'available', days: [{ day: '2026-12-26', totalTokens: 123, calls: 2 }] })
    })
    const handler = injected.get(IpcChannels.agentHallDshDailyUsage)!
    expect(await handler({}, { timeZone: 'UTC', days: ['2026-12-26'] })).toEqual({
      state: 'available', days: [{ day: '2026-12-26', totalTokens: 123, calls: 2 }]
    })

    const defaults = installIpc()
    const read = defaults.get(IpcChannels.agentHallDshDailyUsage)!
    expect(await read({}, { timeZone: 'UTC', days: ['2026-02-30'] })).toEqual({ state: 'rejected', reasonCode: 'request-invalid' })
    expect(await read({}, { timeZone: 'Not/AZone', days: ['2026-12-26'] })).toEqual({ state: 'rejected', reasonCode: 'request-invalid' })
    expect(await read({}, { timeZone: 'UTC', days: [] })).toEqual({ state: 'available', days: [] })
  })

  it('读口抛错 → unavailable / usage-query-failed，不把异常原文或 0 回给渲染层', async () => {
    const injected = installIpc({
      dshDailyUsage: async () => { throw new Error('secret-path /Users/x/usage.sqlite') }
    })
    const handler = injected.get(IpcChannels.agentHallDshDailyUsage)!
    expect(await handler({}, { timeZone: 'UTC', days: ['2026-12-26'] })).toEqual({
      state: 'unavailable', reasonCode: 'usage-query-failed'
    })
  })
})

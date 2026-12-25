import { afterEach, describe, expect, it } from 'vitest'

import { intelligenceAgentRoles, INTELLIGENCE_MONKEY_AGENT_ID } from '../agents/roles'
import {
  createMonkeySquadStatusReader,
  newsAnalysisMainDutyIdle,
  setNewsAnalysisMainDutyBusyProbe,
  type MonkeySquadRunRow,
  type MonkeySquadSnapshotRow,
  type MonkeySquadStatusRepository
} from './monkeySquadStatus'
import {
  monkeyJuniorTaskOf,
  registerMonkeyJuniorTask,
  resetMonkeyJuniorTasksForTests
} from './monkeyJuniorTaskRegistry'

const NOW = '2026-12-25T12:00:00.000Z'
const SNAP = (itemId: string, title: string): MonkeySquadSnapshotRow => ({
  id: 'snap-1',
  trigger: { itemId },
  facts: [{ factId: `triggered-news:${itemId}`, subjectLabel: title }]
})

function repository(
  runs: readonly MonkeySquadRunRow[],
  snapshots: Readonly<Record<string, MonkeySquadSnapshotRow>> = {}
): MonkeySquadStatusRepository {
  return {
    listRuns: () => runs,
    getSnapshot: (id) => snapshots[id]
  }
}

const newsRun = (overrides: Partial<MonkeySquadRunRow> & Pick<MonkeySquadRunRow, 'id' | 'status'>): MonkeySquadRunRow => ({
  analysisKind: 'news',
  moduleId: 'news-sentiment',
  queuedAt: '2026-12-25T11:50:00.000Z',
  snapshotId: 'snap-1',
  ...overrides
})

afterEach(() => {
  resetMonkeyJuniorTasksForTests()
  setNewsAnalysisMainDutyBusyProbe(undefined)
})

describe('queryMonkeySquadStatus 读口（申猴小弟、真实状态）', () => {
  it('名单只含申猴小弟（不含申猴本人），按角色表 order 排序、中英两语来自角色表', () => {
    const reader = createMonkeySquadStatusReader({ repository: repository([]), now: () => NOW })
    const result = reader()
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.asOf).toBe(NOW)
    expect(result.members.map((member) => member.agentId)).toEqual([
      'zodiac-monkey-fetch',
      'zodiac-monkey-digest',
      'zodiac-monkey-news-a',
      'zodiac-monkey-news-b'
    ])
    expect(result.members.some((member) => member.agentId === INTELLIGENCE_MONKEY_AGENT_ID)).toBe(false)
    expect(result.members[0]).toMatchObject({
      name: { 'zh-CN': '青尾', 'en-US': 'Qingwei' },
      roleTitle: { 'zh-CN': '取数', 'en-US': 'Fetch' },
      tone: 'qing',
      role: 'deputy',
      ownerAgentId: 'zodiac-monkey',
      status: 'idle'
    })
    expect(result.members[2]).toMatchObject({
      name: { 'zh-CN': '白尾', 'en-US': 'Baiwei' },
      roleTitle: { 'zh-CN': '新闻分析', 'en-US': 'News analysis' },
      tone: 'mo',
      status: 'idle'
    })
    expect(result.sources).toEqual({ analysisRuns: 'available', taskRegistry: 'available' })
  })

  it('新增角色行自动成为班组卡（不靠 UI 固定名单）', () => {
    const roles = [
      ...intelligenceAgentRoles,
      {
        ...intelligenceAgentRoles[intelligenceAgentRoles.length - 1]!,
        zodiacKey: 'deputy-monkey-extra',
        agentId: 'zodiac-monkey-extra',
        zh: '灰尾',
        en: 'Huiwei',
        title: '灰尾 · 新闻分析',
        order: '0905'
      }
    ]
    const reader = createMonkeySquadStatusReader({ repository: repository([]), roles, now: () => NOW })
    const result = reader()
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.members.map((member) => member.agentId)).toContain('zodiac-monkey-extra')
    const extra = result.members.find((member) => member.agentId === 'zodiac-monkey-extra')
    expect(extra).toMatchObject({ name: { 'zh-CN': '灰尾', 'en-US': 'Huiwei' }, status: 'idle' })
  })

  it('running 新闻 run：绑定的白尾显示运行中 + 真实标题/itemId/runId/startedAt；queued 绑定显示排队与 queuedCount', () => {
    const running = newsRun({
      id: 'run-a', status: 'running', assignedAuthorAgentId: 'zodiac-monkey-news-a',
      startedAt: '2026-12-25T11:55:00.000Z'
    })
    const queuedA = newsRun({
      id: 'run-a2', status: 'queued', assignedAuthorAgentId: 'zodiac-monkey-news-a',
      queuedAt: '2026-12-25T11:56:00.000Z', snapshotId: 'snap-2'
    })
    const queuedB = newsRun({
      id: 'run-b', status: 'queued', assignedAuthorAgentId: 'zodiac-monkey-news-b',
      queuedAt: '2026-12-25T11:57:00.000Z'
    })
    const reader = createMonkeySquadStatusReader({
      repository: repository([running, queuedA, queuedB], {
        'snap-1': SNAP('item-1', 'BTC ETF 净流入创新高'),
        'snap-2': SNAP('item-2', '第二条新闻')
      }),
      now: () => NOW
    })
    const result = reader()
    if (result.state !== 'available') throw new Error('expected available')
    const white = result.members.find((member) => member.agentId === 'zodiac-monkey-news-a')!
    expect(white).toMatchObject({
      status: 'running',
      queuedCount: 1,
      task: {
        kind: 'news-analysis',
        title: 'BTC ETF 净流入创新高',
        itemId: 'item-1',
        runId: 'run-a',
        startedAt: '2026-12-25T11:55:00.000Z'
      }
    })
    const zhu = result.members.find((member) => member.agentId === 'zodiac-monkey-news-b')!
    expect(zhu).toMatchObject({
      status: 'queued',
      queuedCount: 1,
      task: { kind: 'news-analysis', title: 'BTC ETF 净流入创新高', runId: 'run-b', queuedAt: '2026-12-25T11:57:00.000Z' }
    })
  })

  it('旧行无派工绑定但 authorBotId=小弟 可认；绑定为申猴的旧回填行不计给小弟', () => {
    const legacyDeputy = newsRun({ id: 'run-old', status: 'running', authorBotId: 'zodiac-monkey-fetch', assignedAuthorAgentId: null })
    const legacyMonkey = newsRun({ id: 'run-monkey', status: 'running', assignedAuthorAgentId: 'zodiac-monkey' })
    const reader = createMonkeySquadStatusReader({
      repository: repository([legacyDeputy, legacyMonkey], { 'snap-1': SNAP('item-1', '旧新闻') }),
      now: () => NOW
    })
    const result = reader()
    if (result.state !== 'available') throw new Error('expected available')
    const qing = result.members.find((member) => member.agentId === 'zodiac-monkey-fetch')!
    expect(qing.status).toBe('running')
    expect(qing.task).toMatchObject({ kind: 'news-analysis', title: '旧新闻', runId: 'run-old' })
    expect(result.members.find((member) => member.agentId === 'zodiac-monkey-news-a')?.status).toBe('idle')
  })

  it('青尾主职责登记 active → running + 真实 label；无登记无 run → idle；不把轮播/别的标题套给成员', () => {
    const release = registerMonkeyJuniorTask({ agentId: 'zodiac-monkey-fetch', kind: 'hot-topics', label: 'classify', startedAt: '2026-12-25T11:58:00.000Z' })
    const reader = createMonkeySquadStatusReader({ repository: repository([]), now: () => NOW })
    const result = reader()
    if (result.state !== 'available') throw new Error('expected available')
    const qing = result.members.find((member) => member.agentId === 'zodiac-monkey-fetch')!
    expect(qing).toMatchObject({ status: 'running', task: { kind: 'hot-topics', label: 'classify', startedAt: '2026-12-25T11:58:00.000Z' } })
    expect(qing.task?.title).toBeUndefined()
    expect(result.members.find((member) => member.agentId === 'zodiac-monkey-digest')).toMatchObject({ status: 'idle' })
    release()
    expect(monkeyJuniorTaskOf('zodiac-monkey-fetch')).toBeUndefined()
    const after = reader()
    if (after.state !== 'available') throw new Error('expected available')
    expect(after.members.find((member) => member.agentId === 'zodiac-monkey-fetch')).toMatchObject({ status: 'idle' })
    expect(after.members.find((member) => member.agentId === 'zodiac-monkey-fetch')?.task).toBeUndefined()
  })

  it('墨尾 blogger-lead / blogger-value 主职责任务按真实 label 显示 running', () => {
    for (const [kind, label] of [['blogger-lead', 'lead'], ['blogger-value', 'value']] as const) {
      const release = registerMonkeyJuniorTask({ agentId: 'zodiac-monkey-digest', kind, label })
      const reader = createMonkeySquadStatusReader({ repository: repository([]), now: () => NOW })
      const result = reader()
      if (result.state !== 'available') throw new Error('expected available')
      expect(result.members.find((member) => member.agentId === 'zodiac-monkey-digest')).toMatchObject({
        status: 'running',
        task: { kind, label }
      })
      release()
    }
  })

  it('新闻 run 读失败/未接 → 对应成员 unknown（不画 idle）；不可用时若已确认 running 仍保 running', () => {
    const unavailable = createMonkeySquadStatusReader({ repository: {}, now: () => NOW })
    const result = unavailable()
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.sources.analysisRuns).toBe('unavailable')
    for (const member of result.members) {
      expect(member.status).toBe('unknown')
      expect(member.unknownReason).toBe('analysis-runs-unavailable')
      expect(member.task).toBeUndefined()
    }
    const throwing = createMonkeySquadStatusReader({
      repository: { listRuns: () => { throw new Error('sqlite locked') } },
      now: () => NOW
    })
    const thrown = throwing()
    if (thrown.state !== 'available') throw new Error('expected available')
    expect(thrown.members.every((member) => member.status === 'unknown')).toBe(true)
  })

  it('主职责任务登记表未接 → 青尾/墨尾 unknown（不当空闲），专职仍可 idle', () => {
    const reader = createMonkeySquadStatusReader({ repository: repository([]), readMainDutyTask: null, now: () => NOW })
    const result = reader()
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.sources.taskRegistry).toBe('unavailable')
    const qing = result.members.find((member) => member.agentId === 'zodiac-monkey-fetch')!
    expect(qing).toMatchObject({ status: 'unknown', unknownReason: 'task-registry-unavailable' })
    expect(result.members.find((member) => member.agentId === 'zodiac-monkey-digest')?.status).toBe('unknown')
    expect(result.members.find((member) => member.agentId === 'zodiac-monkey-news-a')?.status).toBe('idle')
  })

  it('running/queued 新闻 run 在状态源不可用时仍显示已确认任务', () => {
    const reader = createMonkeySquadStatusReader({
      readMainDutyTask: null,
      repository: repository([newsRun({ id: 'run-q', status: 'queued', assignedAuthorAgentId: 'zodiac-monkey-news-a' })]),
      now: () => NOW
    })
    const result = reader()
    if (result.state !== 'available') throw new Error('expected available')
    const white = result.members.find((member) => member.agentId === 'zodiac-monkey-news-a')!
    expect(white.status).toBe('queued')
    expect(white.queuedCount).toBe(1)
  })
})

describe('mainDutyIdle（作者池分派回调）', () => {
  it('无 active 任务且忙探针说空闲 → true；探针未接/抛错/说忙 → false（fail-closed）', () => {
    expect(newsAnalysisMainDutyIdle('zodiac-monkey-fetch')).toBe(false)
    setNewsAnalysisMainDutyBusyProbe(() => false)
    expect(newsAnalysisMainDutyIdle('zodiac-monkey-fetch')).toBe(true)
    setNewsAnalysisMainDutyBusyProbe(() => true)
    expect(newsAnalysisMainDutyIdle('zodiac-monkey-fetch')).toBe(false)
    setNewsAnalysisMainDutyBusyProbe(() => { throw new Error('job runtime unavailable') })
    expect(newsAnalysisMainDutyIdle('zodiac-monkey-fetch')).toBe(false)
  })

  it('有 active 主职责任务即使探针说空闲也不空闲；finally 释放后恢复', () => {
    setNewsAnalysisMainDutyBusyProbe(() => false)
    const release = registerMonkeyJuniorTask({ agentId: 'zodiac-monkey-fetch', kind: 'hot-topics', label: 'patrol' })
    expect(newsAnalysisMainDutyIdle('zodiac-monkey-fetch')).toBe(false)
    release()
    expect(newsAnalysisMainDutyIdle('zodiac-monkey-fetch')).toBe(true)
  })
})

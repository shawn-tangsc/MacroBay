import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import type { IpcMain } from 'electron'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { beginAgentTask } from '@platform/agent-hall/ai/agentTaskHandle'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import { resetWorkRecordRuntimeForTests } from '@platform/agent-hall/runtime/records'
import { IpcChannels } from '@platform/desktop/ipc/channels'
import { registerAgentHallIpc } from '@platform/desktop/main/ipc/agentHallIpc'

import { resetHallStreamLanguageForTests, setHallStreamLanguage } from '@capabilities/event-watch'
import { createWorkLogStore } from '@platform/agent-hall'
import { hallStreamLineTextOf } from '@platform/agent-hall/runtime/workLogStreamLine'

const TITLE_RAT = 'pages.intelligence.portal.dashboard.workLog.title.rat.aiAction'
const TITLE_OX = 'pages.intelligence.portal.dashboard.workLog.title.ox.aiAction'

beforeEach(() => {
  resetHallStreamForTests()
  resetHallStreamLanguageForTests()
})

afterEach(() => {
  resetHallStreamForTests()
  resetHallStreamLanguageForTests()
  resetWorkRecordRuntimeForTests()
})

function database(): DatabaseSync {
  return new DatabaseSync(':memory:')
}

function baseEntry(workKey: string, revision: number, status: 'running' | 'succeeded' | 'failed' | 'stopped') {
  return {
    workKey,
    revision,
    actorKey: 'zodiac-rat',
    eventKind: 'work' as const,
    status,
    occurredAt: '2026-12-18T02:00:00.000Z',
    recordedAt: '2026-12-18T02:00:00.000Z',
    titleKey: TITLE_RAT,
    detailRef: { runId: workKey }
  }
}

describe('工作记录顺带写 zsh 流水（§9.5）', () => {
  it('主动留痕（appendWorkLog）：每次写一行、内容是人话（谁/干了什么/结果），不印 actorKey/键名', () => {
    const store = createWorkLogStore(database())
    store.appendWorkLog(baseEntry('run:a', 1, 'running'))
    expect(readHallLines()).toHaveLength(1)
    const first = readHallLines()[0]!
    expect(first.text).toContain('子鼠')
    expect(first.text).toContain('行情观察')
    expect(first.text).toContain('进行中')
    expect(first.text).not.toContain('zodiac-rat')
    expect(first.text).not.toContain(TITLE_RAT)

    store.appendWorkLog(baseEntry('run:a', 2, 'succeeded'))
    expect(readHallLines()).toHaveLength(2)
    expect(readHallLines()[1]!.text).toContain('已完成')
    expect(readHallLines()[1]!.text).not.toContain('run:a')
  })

  it('beginAgentTask：start / handoff / 接手 / finish / fail / stop 各一行，交接有人名与关系', () => {
    createWorkLogStore(database())
    const handle = beginAgentTask({ actorId: 'zodiac-rat', workKey: 'run:b', titleKey: TITLE_RAT, goal: '' })
    handle.handoff({ to: 'zodiac-ox', goal: 'sub', labelKey: TITLE_OX })
    handle.finish({})
    const lines = readHallLines().map((line) => line.text)
    expect(lines).toHaveLength(4)
    expect(lines[0]).toContain('子鼠')
    expect(lines[0]).toContain('进行中')
    expect(lines[1]).toContain('已交给 丑牛')
    expect(lines[2]).toContain('从 子鼠 接手')
    expect(lines[3]).toContain('已完成')
    for (const line of lines) {
      expect(line).not.toContain('zodiac-')
      expect(line).not.toContain('pages.intelligence')
    }

    beginAgentTask({ actorId: 'zodiac-rat', workKey: 'run:fail', titleKey: TITLE_RAT, goal: '' }).fail('model-not-ready')
    beginAgentTask({ actorId: 'zodiac-rat', workKey: 'run:stop', titleKey: TITLE_RAT, goal: '' }).stop('aborted')
    const tail = readHallLines().slice(-4).map((line) => line.text)
    expect(tail).toContainEqual(expect.stringContaining('失败'))
    expect(tail).toContainEqual(expect.stringContaining('已中止'))
  })

  it('写一条记录后经 agentHall.stream IPC 就能读到那一行', () => {
    const store = createWorkLogStore(database())
    store.appendWorkLog(baseEntry('run:ipc', 1, 'succeeded'))
    const handlers = new Map<string, (event: unknown, payload?: unknown) => unknown>()
    registerAgentHallIpc({ handle: (channel: string, handler: (event: unknown, payload?: unknown) => unknown) => handlers.set(channel, handler) } as unknown as IpcMain)
    const response = handlers.get(IpcChannels.agentHallStream)!({}) as { state: string; lines: { text: string }[] }
    expect(response.state).toBe('available')
    expect(response.lines.some((line) => line.text.includes('已完成'))).toBe(true)
  })

  it('标题键解析不出时退回角色名，不印键名/actorKey；语言跟着缓存切换', () => {
    const store = createWorkLogStore(database())
    // 机械层（beginAgentTask）的 labelKey 可能不是产品文案键：解析不出就退回角色名。
    const handle = beginAgentTask({ actorId: 'zodiac-rat', workKey: 'run:fallback', titleKey: 'internal.unknown.key', goal: '' })
    handle.finish({})
    const fallback = readHallLines()[0]!.text
    expect(fallback).toContain('子鼠')
    expect(fallback).not.toContain('internal.unknown.key')
    expect(fallback).not.toContain('zodiac-rat')

    setHallStreamLanguage('en-US')
    store.appendWorkLog(baseEntry('run:en', 1, 'running'))
    const english = readHallLines().at(-1)!.text
    expect(english).toContain('Rat')
    expect(english).toContain('Running')
    expect(english).not.toContain('子鼠')
  })
})

describe('zsh 流水最终配色分段（2026-12-18 最终版）', () => {
  const titleOf = (actor: string) => `pages.intelligence.portal.dashboard.workLog.title.${actor}.aiAction`
  const base = { actorKey: 'zodiac-rat', titleKey: TITLE_RAT, status: 'running' } as const

  it('每个角色一行：标题段带对应身份色名，结果段中性，分段拼回原文', () => {
    const cases: Array<[string, string, Record<string, string | number> | undefined, string]> = [
      ['zodiac-rat', TITLE_RAT, undefined, 'sky'],
      ['zodiac-ox', TITLE_OX, undefined, 'orange'],
      ['zodiac-tiger', titleOf('tiger'), undefined, 'red'],
      ['zodiac-rabbit', titleOf('rabbit'), { editionDate: '12-18', newsItems: 2, macroItems: 1 }, 'rose'],
      ['zodiac-dragon', titleOf('dragon'), { object: '美债 10Y' }, 'periwinkle'],
      ['zodiac-snake', titleOf('snake'), undefined, 'green'],
      ['zodiac-horse', TITLE_RAT, undefined, 'brown'],
      ['zodiac-goat', titleOf('goat'), { object: '稳定币净流' }, 'yellow'],
      ['zodiac-monkey', titleOf('monkey'), undefined, 'violet'],
      ['zodiac-rooster', titleOf('rooster'), { object: '开盘' }, 'lime'],
      ['zodiac-dog', titleOf('dog'), { object: 'BTC 清算' }, 'teal'],
      ['zodiac-pig', TITLE_RAT, undefined, 'magenta'],
      ['chief', 'workLog.hall.chiefDispatch', { target: '申猴' }, 'aqua'],
      ['channel-bot', 'workLog.hall.channelReply', undefined, 'bronze']
    ]
    for (const [actorKey, titleKey, titleParams, color] of cases) {
      const line = hallStreamLineTextOf({
        actorKey,
        titleKey,
        ...(titleParams === undefined ? {} : { titleParams }),
        status: 'running'
      })
      expect(line.roleColor, actorKey).toBe(color)
      expect(line.parts?.[0]?.kind, actorKey).toBe('title')
      expect(line.parts?.map((part) => part.text).join(''), actorKey).toBe(line.text)
      expect(line.parts?.some((part) => part.kind === 'failure'), actorKey).toBe(false)
    }
  })

  it('失败行：失败词只有一处，分段拼回原文；一行最多三段（标题/结果/失败词）', () => {
    const failed = hallStreamLineTextOf({ ...base, status: 'failed' })
    expect(failed.parts?.map((part) => part.text).join('')).toBe(failed.text)
    expect(failed.parts?.filter((part) => part.kind === 'failure').map((part) => part.text)).toEqual(['失败'])
    expect(failed.parts?.filter((part) => part.kind === 'title')).toHaveLength(1)
    expect(failed.parts?.length).toBeLessThanOrEqual(3)
    expect(failed.roleColor).toBe('sky')
    expect(hallStreamLineTextOf(base).parts?.some((part) => part.kind === 'failure')).toBe(false)
    expect(hallStreamLineTextOf({ ...base, status: 'succeeded' }).parts?.some((part) => part.kind === 'failure')).toBe(false)
    // refused / stopped / skipped 不染红（只有生命周期 failed 才拆失败词）。
    for (const status of ['stopped', 'refused', 'skipped']) {
      expect(hallStreamLineTextOf({ ...base, status }).parts?.some((part) => part.kind === 'failure'), status).toBe(false)
    }
  })

  it('英文失败词取同一套状态词文案 Failed', () => {
    setHallStreamLanguage('en-US')
    const failed = hallStreamLineTextOf({ ...base, status: 'failed' })
    expect(failed.parts?.filter((part) => part.kind === 'failure').map((part) => part.text)).toEqual(['Failed'])
    expect(failed.parts?.map((part) => part.text).join('')).toBe(failed.text)
    setHallStreamLanguage('zh-CN')
  })

  it('交棒/接手行按做这一行的角色上色（发起方/接手方），结果段中性', () => {
    const handoff = hallStreamLineTextOf({ ...base, handoffTo: 'zodiac-ox' })
    expect(handoff.roleColor).toBe('sky')
    expect(handoff.parts?.[0]?.kind).toBe('title')
    expect(handoff.parts?.filter((part) => part.kind === 'result').map((part) => part.text).join('')).toContain('已交给')
    const accepted = hallStreamLineTextOf({ actorKey: 'zodiac-ox', titleKey: TITLE_OX, status: 'running', acceptedFrom: 'zodiac-rat' })
    expect(accepted.roleColor).toBe('orange')
    expect(accepted.parts?.[0]?.kind).toBe('title')
    expect(accepted.parts?.filter((part) => part.kind === 'result').map((part) => part.text).join('')).toContain('接手')
  })

  it('未知角色或解不出标题：roleColor 缺省（整行中性）', () => {
    expect(hallStreamLineTextOf({ ...base, actorKey: 'ghost' }).roleColor).toBeUndefined()
    expect(hallStreamLineTextOf({ ...base, titleKey: 'internal.unknown.key' }).roleColor).toBeUndefined()
  })
})

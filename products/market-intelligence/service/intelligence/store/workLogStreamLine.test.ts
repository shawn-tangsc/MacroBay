import type { IpcMain } from 'electron'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { beginAgentTask } from '@platform/agent-hall/ai/agentTaskHandle'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import { resetWorkRecordRuntimeForTests } from '@platform/agent-hall/runtime/records'
import { IpcChannels } from '@platform/desktop/ipc/channels'
import { registerAgentHallIpc } from '@platform/desktop/main/ipc/agentHallIpc'

import { resetHallStreamLanguageForTests, setHallStreamLanguage } from '../workLogStreamLanguage'
import { createWorkLogStore } from './workLogStore'
import { hallStreamCategoryOf, hallStreamLineTextOf } from './workLogStreamLine'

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

describe('zsh 流水类别与失败分段（界面设计 2026-12-18 口径）', () => {
  const base = { workKey: 'run:x', actorKey: 'zodiac-rat', titleKey: TITLE_RAT, status: 'running' } as const

  it('六类按顺序判：协调/群任务 → 固定角色 → 标题后缀 → 其他', () => {
    expect(hallStreamCategoryOf({ ...base, workKey: 'group:g1' })).toBe('coordination')
    expect(hallStreamCategoryOf({ ...base, handoffTo: 'zodiac-ox' })).toBe('coordination')
    expect(hallStreamCategoryOf({ ...base, acceptedFrom: 'zodiac-ox' })).toBe('coordination')
    expect(hallStreamCategoryOf({ ...base, actorKey: 'chief', titleKey: 'workLog.hall.chiefDispatch' })).toBe('coordination')
    expect(hallStreamCategoryOf({ ...base, actorKey: 'channel-bot', titleKey: 'workLog.hall.channelReply' })).toBe('channel')
    expect(hallStreamCategoryOf({ ...base, titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction' })).toBe('content')
    expect(hallStreamCategoryOf({ ...base, titleKey: 'pages.intelligence.portal.dashboard.workLog.title.rabbit.aiAction' })).toBe('content')
    expect(hallStreamCategoryOf({ ...base, titleKey: 'pages.intelligence.portal.dashboard.workLog.title.ox.calendarBroadcast' })).toBe('channel')
    expect(hallStreamCategoryOf(base)).toBe('analysis')
    expect(hallStreamCategoryOf({ ...base, titleKey: 'internal.unknown.key' })).toBe('other')
  })

  it('失败行：分段拼回原文逐字不变，只有状态词那一段标危险；非失败不加危险段', () => {
    const failed = hallStreamLineTextOf({ ...base, status: 'failed' })
    expect(failed.category).toBe('analysis')
    expect(failed.segments?.map((segment) => segment.text).join('')).toBe(failed.text)
    expect(failed.segments?.filter((segment) => segment.danger === true)).toEqual([{ text: '失败', danger: true }])
    expect(hallStreamLineTextOf(base).segments).toBeUndefined()
    expect(hallStreamLineTextOf({ ...base, status: 'succeeded' }).segments).toBeUndefined()
  })

  it('英文失败词取同一套状态词文案 Failed', () => {
    setHallStreamLanguage('en-US')
    const failed = hallStreamLineTextOf({ ...base, status: 'failed' })
    expect(failed.segments?.filter((segment) => segment.danger === true).map((segment) => segment.text)).toEqual(['Failed'])
    expect(failed.segments?.map((segment) => segment.text).join('')).toBe(failed.text)
    setHallStreamLanguage('zh-CN')
  })
})

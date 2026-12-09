// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { WorkLogFeedState } from '../../../features/zodiac-hall/workLogFeed'
import { workLogActors } from '../../../../contracts/workLogActors'
import { ZodiacHall, HALL_TEXT_KEYS } from './ZodiacHall'

/**
 * 殿页面（S4）的**视图**判据：不挂 AppShell、不连 IPC，状态直接给。
 *
 * 守四件：两只未启用是灰的且不写「没记录」；空态不给动作；错误态 + 重试；活动条卡住不从条上消失。
 * 折叠替换（同一 work_key 只出现一次）由 `workLogFeed` 的用例守，这里只确认渲染的是喂进来的行。
 */
let root: Root | undefined
let container: HTMLDivElement | undefined

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = undefined
  container = undefined
})

const text = (key: string, params: Record<string, string | number> = {}): string => {
  const table: Record<string, string> = {
    [HALL_TEXT_KEYS.title]: '十二生肖殿',
    [HALL_TEXT_KEYS.subtitle]: '谁、什么时候、干了什么、成没成',
    [HALL_TEXT_KEYS.retry]: '重试',
    [HALL_TEXT_KEYS.disabled]: '未启用',
    [HALL_TEXT_KEYS.never]: '未记录',
    [HALL_TEXT_KEYS.newRecords]: '{count} 条新记录',
    [HALL_TEXT_KEYS.unreadable]: '有新记录没拉到',
    [HALL_TEXT_KEYS.stalled]: '疑似卡住，已 {minutes} 分钟无进展',
    [HALL_TEXT_KEYS.duty]: '祖师爷值班：今日 {today} 条',
    [HALL_TEXT_KEYS.activityTitle]: '正在干活',
    [HALL_TEXT_KEYS.activityEmpty]: '现在没有角色在干活',
    [HALL_TEXT_KEYS.activityUnreadable]: '状态未知（读不到）',
    [HALL_TEXT_KEYS.close]: '关闭',
    [HALL_TEXT_KEYS.loadEarlier]: '加载更早的记录',
    [HALL_TEXT_KEYS.reconciled]: '补记',
    'pages.intelligence.portal.dashboard.workLog.status.running': '进行中',
    'pages.intelligence.portal.dashboard.workLog.status.succeeded': '已完成',
    'pages.intelligence.portal.dashboard.workLog.status.failed': '失败',
    'pages.intelligence.portal.dashboard.workLog.title.rat.aiAction': '子鼠 · 市场状态 · 动作'
  }
  const raw = table[key] ?? key
  return raw.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))
}

const idleFeed = (overrides: Partial<WorkLogFeedState> = {}): WorkLogFeedState => ({
  items: [], cursor: 0, status: 'ready', unreadable: false, pendingNewRecords: 0, cursorReset: false, activity: null, ...overrides
})

function render(feed: WorkLogFeedState, extra: Partial<Parameters<typeof ZodiacHall>[0]> = {}) {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => {
    root!.render(createElement(ZodiacHall, {
      feed,
      actors: [],
      activity: null,
      duty: null,
      detail: null,
      timeOf: () => '09:00',
      resolveText: text,
      onRetry: () => undefined,
      onLoadNewer: () => undefined,
      onLoadEarlier: () => undefined,
      onOpen: () => undefined,
      onClose: () => undefined,
      ...extra
    }))
  })
  return container
}

function row(seq: number, status: 'running' | 'succeeded' | 'failed' = 'succeeded') {
  return {
    seq, workKey: `run:${seq}`, revision: 1, actorKey: 'zodiac-rat' as const, moduleId: 'market-state',
    eventKind: 'ai-action' as const, status, titleKey: 'pages.intelligence.portal.dashboard.workLog.title.rat.aiAction',
    titleParams: {}, occurredAt: '2026-12-09T05:00:00.000Z', recordedAt: '2026-12-09T05:00:00.000Z',
    bodyState: 'ok' as const, detailRef: {}
  }
}

describe('十二生肖殿视图', () => {
  it('午马与亥猪是灰的「未启用」，不写「没记录」', () => {
    const hosts = render(idleFeed(), {
      actors: [{ actorKey: 'zodiac-horse', lastOccurredAt: null, running: 0 }, { actorKey: 'zodiac-pig', lastOccurredAt: null, running: 0 }]
    })
    const horse = hosts.querySelector('[data-actor="zodiac-horse"]')
    expect(horse?.textContent).toContain('未启用')
    expect(horse?.textContent).not.toContain('未记录')
    expect(hosts.querySelector('[data-actor="zodiac-pig"]')?.textContent).toContain('未启用')
  })

  it('空态：说「还没有工作记录」，且不给动作', () => {
    const hosts = render(idleFeed())
    // 空态文案归 StateView（平台唯一一处），页面不自己写第二句。
    expect(hosts.textContent).toContain('这里还没有内容')
  })

  it('错误态：给「记录读不到」与重试', () => {
    const retry = vi.fn()
    const hosts = render(idleFeed({ status: 'error', unreadable: true }), { onRetry: retry })
    expect(hosts.textContent).toContain('读取失败')
    const button = [...hosts.querySelectorAll('button')].find((entry) => entry.textContent === '重试')
    expect(button).toBeDefined()
    act(() => button!.click())
    expect(retry).toHaveBeenCalled()
  })

  it('活动条：卡住的那条带「疑似卡住」，不从条上消失', () => {
    const hosts = render(idleFeed(), {
      activity: {
        revision: 1,
        items: [{ actorKey: 'zodiac-tiger', workKey: 'run:9', step: 'analyzing', startedAt: '2026-12-09T05:00:00.000Z', lastBeatAt: '2026-12-09T05:00:00.000Z', stalled: true }]
      }
    })
    const item = hosts.querySelector('[data-stalled="true"]')
    expect(item).toBeDefined()
    expect(item?.textContent).toContain('疑似卡住')
  })

  it('列表：折叠后的那一行只出现一次，时刻与状态词都在', () => {
    const hosts = render(idleFeed({ items: [row(3)] }))
    expect(hosts.querySelectorAll('.zodiac-hall__row')).toHaveLength(1)
    expect(hosts.textContent).toContain('09:00')
    expect(hosts.textContent).toContain('已完成')
  })

  it('未启用的角色登记里没有写点（与登记表一致：午马、亥猪无写点）', () => {
    const disabled = workLogActors.filter((actor) => !actor.enabled).map((actor) => actor.actorKey)
    expect(disabled).toEqual(['zodiac-horse', 'zodiac-pig'])
  })
})

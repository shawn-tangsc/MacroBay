// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { WorkLogFeedState } from '../../../features/zodiac-hall/workLogFeed'
import { resolveProductTextKey } from '../../../shared/i18n/productTextKey'
import { workLogActors } from '../../../../contracts/workLogActors'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'
import { createOxDivisionMember } from '../../../../contracts/oxDivision'
import type { WorkLogListItem } from '../../../../service/intelligence/store/workLogReader'
import { HALL_TEXT_KEYS, ZodiacHall } from './ZodiacHall'

/**
 * 殿页面（S4）的**视图**判据。文案一律走真 `productText`——上一版这里自造了一张假表，
 * 于是「页面上一个字都没有」时用例照样绿（签字单 A2）。现在断言的是读者真会看到的那句话。
 */
let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
})

/** 真的产品文案；参数替换由平台不做，这里按 hall 的键自己填。 */
const t = (key: string, params: Record<string, string | number> = {}): string =>
  resolveProductTextKey('zh-CN', key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))

const idle = (overrides: Partial<WorkLogFeedState> = {}): WorkLogFeedState => ({
  items: [], cursor: 0, status: 'ready', unreadable: false, pendingNewRecords: 0, cursorReset: false, activity: null, ...overrides
})

function render(feed: WorkLogFeedState, extra: Partial<Parameters<typeof ZodiacHall>[0]> = {}) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => {
    root!.render(createElement(ZodiacHall, {
      feed, actors: [], activity: null, duty: null, detail: null,
      timeOf: () => '09:00', resolveText: t,
      onRetry: () => undefined, onLoadNewer: () => undefined, onLoadEarlier: () => undefined,
      onOpen: () => undefined, onClose: () => undefined,
      ...extra
    }))
  })
  return host
}

describe('每个 hall 文案键中英都解析得出（A2 守卫）', () => {
  it('缺一条就会红——裸键已经坑过一次（整页空白）', () => {
    for (const key of Object.values(HALL_TEXT_KEYS)) {
      expect(resolveProductTextKey('zh-CN', key), `中文缺键：${key}`).not.toBe('')
      expect(resolveProductTextKey('en-US', key), `英文缺键：${key}`).not.toBe('')
    }
  })
})

describe('十二生肖殿视图（真文案）', () => {
  it('午马与亥猪是「未启用」，不是「没记录」', () => {
    const view = render(idle(), {
      actors: [{ actorKey: 'zodiac-horse', lastOccurredAt: null, running: 0 }, { actorKey: 'zodiac-pig', lastOccurredAt: null, running: 0 }]
    })
    const horse = view.querySelector('[data-actor="zodiac-horse"]')
    expect(horse?.textContent).toContain(t(HALL_TEXT_KEYS.disabled))
    expect(horse?.textContent).not.toContain(t(HALL_TEXT_KEYS.never))
  })

  it('空态与错误态用平台既有句子（页面不写第二句）', () => {
    expect(render(idle()).textContent).toContain('这里还没有内容')
    const retry = vi.fn()
    const errorView = render(idle({ status: 'error', unreadable: true }), { onRetry: retry })
    expect(errorView.textContent).toContain('读取失败')
    const button = [...errorView.querySelectorAll('button')].find((entry) => entry.textContent === t(HALL_TEXT_KEYS.retry))
    act(() => button!.click())
    expect(retry).toHaveBeenCalled()
  })

  it('活动条：卡住的那条说「疑似卡住」，且不从条上消失', () => {
    const view = render(idle(), {
      activity: {
        revision: 1,
        items: [{ actorKey: 'zodiac-tiger', workKey: 'run:9', step: 'analyzing', startedAt: '2026-12-09T05:00:00.000Z', lastBeatAt: '2026-12-09T05:00:00.000Z', stalled: true }]
      }
    })
    const item = view.querySelector('[data-stalled="true"]')
    expect(item).toBeDefined()
    expect(item?.textContent).toContain('疑似卡住')
  })

  it('C8 时刻：今天只给时间，跨天才给日期+时间（行与状态条同一格式）', () => {
    const now = new Date('2026-12-09T10:00:00.000Z')
    expect(formatShellClock('2026-12-09T06:00:00.000Z', { timeZone: 'UTC', now })).toBe('06:00')
    expect(formatShellClock('2026-12-07T06:00:00.000Z', { timeZone: 'UTC', now })).toBe('12-07 06:00')
  })

  it('登记表里两只未启用且没有写点', () => {
    expect(workLogActors.filter((actor) => !actor.enabled).map((actor) => actor.actorKey)).toEqual(['zodiac-horse', 'zodiac-pig'])
  })
})


describe('丑牛事业部（用户 2026-12-10：丑牛的一切只在组里）', () => {
  const action = (workKey: string, actorKey: WorkLogListItem['actorKey'], seq: number) => ({
    seq, workKey, revision: 1, actorKey, moduleId: null, eventKind: 'ai-action' as const,
    status: 'succeeded' as const, titleKey: 'pages.intelligence.portal.dashboard.workLog.title.ox.aiAction',
    titleParams: {}, occurredAt: '2026-12-10T08:00:00.000Z', recordedAt: '2026-12-10T08:00:00.000Z',
    bodyState: 'ok' as const, detailRef: {}
  })
  const ox = [
    action('broadcast:a', 'zodiac-ox', 4),
    action('run:b', 'zodiac-ox', 3),
    action('web-backfill:c', 'zodiac-ox', 2)
  ]
  const rabbit = action('briefing:d', 'zodiac-rabbit', 1)

  it('收进组内的三条丑牛动作一条都不留在外层，别的生肖只在外层', () => {
    const view = render(idle({ items: [...ox, rabbit] }))
    const division = view.querySelector('[data-division="ox"]')
    expect(division).not.toBeNull()
    expect(division!.textContent).toContain(t(HALL_TEXT_KEYS.oxDivision))
    const inner = [...division!.querySelectorAll('.zodiac-hall__division-actions li')]
    expect(inner.map((row) => row.getAttribute('data-actor'))).toEqual(['zodiac-ox', 'zodiac-ox', 'zodiac-ox'])
    const outer = [...view.querySelectorAll('.zodiac-hall__list li')]
    expect(outer.map((row) => row.getAttribute('data-actor'))).toEqual(['zodiac-rabbit'])
    // 同一行不许两处都出现。
    expect(view.querySelectorAll('.zodiac-hall__row').length).toBe(4)
  })

  it('组长是丑牛；小弟条目有名字、职责、状态、最近动作，并按状态排序', () => {
    const view = render(idle({ items: [...ox, rabbit] }), {
      divisionMembers: [
        createOxDivisionMember({ memberId: 'm-idle', name: '取证员甲', duty: '补共识', status: 'idle' }),
        createOxDivisionMember({ memberId: 'm-working', name: '取证员乙', duty: '补时刻', status: 'working',
          lastActionAt: '2026-12-10T09:00:00.000Z', lastActionSummary: '补到 19:00' }),
        createOxDivisionMember({ memberId: 'm-done', name: '取证员丙', duty: '补官网', status: 'done',
          lastActionAt: '2026-12-10T07:00:00.000Z' })
      ]
    })
    const division = view.querySelector('[data-division="ox"]')!
    expect(division.textContent).toContain(t(HALL_TEXT_KEYS.oxDivisionLead))
    expect(division.textContent).toContain('丑牛')
    const members = [...division.querySelectorAll('.zodiac-hall__member')]
    expect(members.map((row) => row.getAttribute('data-member'))).toEqual(['m-working', 'm-idle', 'm-done'])
    expect(members[0]!.textContent).toContain('取证员乙')
    expect(members[0]!.textContent).toContain('补时刻')
    expect(members[0]!.textContent).toContain(t(HALL_TEXT_KEYS.oxDivisionStatusWorking))
    expect(members[0]!.textContent).toContain(t(HALL_TEXT_KEYS.oxDivisionLastAction))
    expect(members[1]!.textContent).toContain(t(HALL_TEXT_KEYS.oxDivisionStatusIdle))
    expect(members[2]!.textContent).toContain(t(HALL_TEXT_KEYS.oxDivisionStatusDone))
  })

  it('组里当天空了就写一行「今天没有动作」，没有小弟写「还没有小弟」', () => {
    const view = render(idle({ items: [rabbit] }))
    const division = view.querySelector('[data-division="ox"]')!
    expect(division.textContent).toContain(t(HALL_TEXT_KEYS.oxDivisionNoActions))
    expect(division.textContent).toContain(t(HALL_TEXT_KEYS.oxDivisionNoMembers))
  })

  it('组收起后外层仍不残留丑牛的行', () => {
    const view = render(idle({ items: [...ox, rabbit] }))
    const header = view.querySelector('[data-division="ox"] .ant-collapse-header') as HTMLElement | null
    expect(header).not.toBeNull()
    act(() => header!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(header!.getAttribute('aria-expanded')).toBe('false')
    const outer = [...view.querySelectorAll('.zodiac-hall__list li')]
    expect(outer.map((row) => row.getAttribute('data-actor'))).toEqual(['zodiac-rabbit'])
  })
})

// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, describe, expect, it } from 'vitest'

import type { WorkLogFeedState } from '../../../features/zodiac-hall/workLogFeed'
import type { WorkLogDetail, WorkLogListItem } from '../../../../service/intelligence/store/workLogReader'
import { resolveProductTextKey } from '../../../shared/i18n/productTextKey'
import { TaskDetailDrawer } from './TaskDetailDrawer'
import { ZodiacHall } from './ZodiacHall'

/**
 * 殿读兜底监看（用户 2026-12-14）的五条判据：
 *
 * ① 记录带 `payload.monitor.state=stalled` → 药丸「停住了」、第二行原因取
 *    `monitor.reason` 原文（完整、不加省略号），对象让位；
 * ② `active` → 药丸「进行中」；
 * ③ 没有 monitor 的旧记录 → 显示与现在逐字一致（`settled` 也退回记录终态）；
 * ④ 详情顶部药丸同源；并给一行「最后进展：HH:MM · <为什么算进展>」，
 *    没有 monitor 时整行不出现（不写「暂无」）；
 * ⑤ 内部标识（workKey / roomId / 群名原始串）一律不上屏。
 *
 * 监看块由平台兜底监看写回（`7f3ee33db`…`276d75cc1`）；殿只读，不改 job、不改业务字段。
 */
const REASON = '12 分钟没有新版本，最后一条真消息是 墨鳞（3 分钟前），没人在写'
const ACTIVE_REASON = '有人在写：墨鳞'
const AT = '2026-12-14T09:52:00.000Z'
const ROOM_ID = 'room-internal-1'
const GROUP_NAME = '巳蛇 · 新闻编辑部 · 某帖 09:00:00'
const WORK_KEY = 'postgen:某帖@2026-12-14T08:00:00.000Z'

const monitor = (state: 'active' | 'stalled' | 'settled', reason = state === 'active' ? ACTIVE_REASON : REASON) => ({
  state,
  reason,
  lastProgressAt: AT,
  lastCheckedAt: AT,
  lastSpeaker: '墨鳞',
  escalationCount: state === 'stalled' ? 1 : 0,
  lastEscalatedAt: null
})

const rowOf = (overrides: Readonly<{
  status?: string
  monitor?: ReturnType<typeof monitor> | null
  object?: string
  workKey?: string
}> = {}): WorkLogListItem => {
  const status = overrides.status ?? 'running'
  const workKey = overrides.workKey ?? 'run:某单'
  const payload: Record<string, unknown> = { summary: '正文已出，等审稿' }
  if (overrides.monitor !== undefined && overrides.monitor !== null) payload.monitor = overrides.monitor
  return ({
    seq: 30, workKey, revision: 12, actorKey: 'zodiac-snake', moduleId: 'news',
    eventKind: 'ai-action', status,
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
    titleParams: { object: overrides.object ?? '关于〈某帖〉的帖子' },
    occurredAt: AT, recordedAt: AT, bodyState: 'ok',
    detailRef: { roomId: ROOM_ID, groupName: GROUP_NAME },
    summary: '正文已出，等审稿',
    payload,
    // 殿读的是读口投影 `item.monitor`（`workLogMonitorProjection.test.ts` 守投影本身）；
    // 这里直接按投影后的形状喂给渲染层。
    ...(overrides.monitor === undefined || overrides.monitor === null ? {} : { monitor: overrides.monitor })
  }) as never
}

/** 真文案；参数替换按殿那一层自己做（平台解析器只给键 → 句子）。 */
const t = (key: string, params: Record<string, string | number> = {}): string =>
  resolveProductTextKey('zh-CN', key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))

const idle = (items: readonly WorkLogListItem[]): WorkLogFeedState => ({
  items, cursor: 0, status: 'ready', unreadable: false, pendingNewRecords: 0, cursorReset: false, activity: null,
  hasMore: true, loadingOlder: false
})

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
})

function renderHall(items: readonly WorkLogListItem[]): HTMLElement {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => {
    root!.render(createElement(ZodiacHall, {
      feed: idle(items), actors: [], activity: null, duty: null, detail: null,
      timeOf: () => '09:52', resolveText: t,
      onRetry: () => undefined, onLoadNewer: () => undefined, onLoadEarlier: () => undefined,
      onOpen: () => undefined, onClose: () => undefined
    }))
  })
  return host
}

function renderDrawer(detail: WorkLogDetail): HTMLElement {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => {
    root!.render(createElement(TaskDetailDrawer, {
      detail, resolveText: t, onClose: () => undefined, timeOf: () => '09:52'
    }))
  })
  // 抽屉 portal 挂在 body 上（页面级抽屉），不在挂载点里。
  return document.body
}

const detailOf = (item: WorkLogListItem): WorkLogDetail => ({
  workKey: item.workKey, items: [item], bodyState: 'ok'
})

const cardOf = (view: HTMLElement): Element | null => view.querySelector('li[data-actor] .zodiac-hall__card')

describe('殿列表药丸按 monitor.state 三态（用户 2026-12-14）', () => {
  it('stalled → 「停住了」；第二行原因是 monitor.reason 原文，对象让位、原因不带省略号', () => {
    const view = renderHall([rowOf({
      monitor: monitor('stalled'),
      workKey: WORK_KEY,
      object: '关于〈US Leveraged Chip ETFs Repeat Korea’s $12 Billion Wipeout〉的帖子'
    })])
    const card = cardOf(view)
    const pill = card?.querySelector('.status-pill')
    expect(pill?.textContent, '停住的单药丸不是「停住了」').toBe('停住了')
    expect(pill?.className, '停住要用警示色，不是进行中').toContain('status-pill--warn')

    const reason = card?.querySelector('.zodiac-hall__card-reason')
    expect(reason?.textContent, '第二行原因必须是 monitor.reason 原文').toBe(REASON)
    expect(reason?.textContent ?? '').not.toContain('…')
    expect(card?.querySelector('.zodiac-hall__card-object')?.textContent?.endsWith('…'), '对象要压，原因不压').toBe(true)
  })

  it('active → 「进行中」', () => {
    const view = renderHall([rowOf({ monitor: monitor('active') })])
    const pill = cardOf(view)?.querySelector('.status-pill')
    expect(pill?.textContent).toBe('进行中')
    expect(pill?.className).toContain('status-pill--info')
  })

  it('没有 monitor 的旧记录：药丸与第二行与现在逐字一致', () => {
    const view = renderHall([rowOf({ status: 'running', monitor: null })])
    const card = cardOf(view)
    expect(card?.querySelector('.status-pill')?.textContent).toBe('进行中')
    expect(card?.querySelector('.zodiac-hall__card-reason')).toBeNull()
    expect(card?.querySelector('.zodiac-hall__card-title')?.textContent).toBe('「关于〈某帖〉的帖子」')
  })

  it('settled → 沿用记录终态（已完成），不另造状态', () => {
    const view = renderHall([rowOf({ status: 'succeeded', monitor: monitor('settled') })])
    const card = cardOf(view)
    expect(card?.querySelector('.status-pill')?.textContent).toBe('已完成')
    expect(card?.querySelector('.zodiac-hall__card-reason')).toBeNull()
  })

  it('终态记录上残留的 active 监看不许盖住「已完成」（写回是上一轮的事）', () => {
    const view = renderHall([rowOf({ status: 'succeeded', monitor: monitor('active') })])
    expect(cardOf(view)?.querySelector('.status-pill')?.textContent).toBe('已完成')
  })
})

describe('殿列表不上屏内部标识（用户 2026-12-11）', () => {
  it('停住行的原因里只有人话，workKey / roomId / 群名原始串都不出现', () => {
    const view = renderHall([rowOf({ monitor: monitor('stalled'), workKey: WORK_KEY })])
    const text = view.textContent ?? ''
    expect(text).toContain(REASON)
    expect(text).not.toContain(WORK_KEY)
    expect(text).not.toContain(ROOM_ID)
    expect(text).not.toContain(GROUP_NAME)
    expect(text).not.toMatch(/postgen:|room-internal/)
  })
})

describe('详情：顶部药丸同源 + 「最后进展」一行（用户 2026-12-14）', () => {
  it('stalled：抽屉头药丸「停住了」，并在内容之上给「最后进展：HH:MM」', () => {
    const item = rowOf({ monitor: monitor('stalled'), workKey: WORK_KEY })
    const view = renderDrawer(detailOf(item))
    const dialog = view.querySelector('[role="dialog"]')
    expect(dialog?.querySelector('.status-pill')?.textContent).toBe('停住了')
    const progress = dialog?.querySelector('.zodiac-task-detail__progress')
    expect(progress, '详情缺「最后进展」一行').not.toBeNull()
    expect(progress?.textContent).toBe('最后进展：09:52')
  })

  it('active：状态写明「为什么算进展」——最后进展：HH:MM · 原因', () => {
    const item = rowOf({ monitor: monitor('active') })
    const view = renderDrawer(detailOf(item))
    const progress = view.querySelector('.zodiac-task-detail__progress')
    expect(progress?.textContent).toBe(`最后进展：09:52 · ${ACTIVE_REASON}`)
  })

  it('没有 monitor：整行不出现，也不写「暂无」', () => {
    const item = rowOf({ monitor: null })
    const view = renderDrawer(detailOf(item))
    expect(view.querySelector('.zodiac-task-detail__progress')).toBeNull()
    expect(view.textContent ?? '').not.toContain('最后进展')
  })

  it('终态记录上残留的 active 监看：详情没有「最后进展」、屏幕不出现「有人在写」', () => {
    // 兜底收口会把 running 期间写下的 monitor 整块复制进终态记录（界面设计 2026-12-14 指出的真形状）：
    // 药丸按记录终态说「已完成」，下面就不能再说「有人在写」。
    const item = rowOf({ status: 'succeeded', monitor: monitor('active') })
    const view = renderDrawer(detailOf(item))
    const dialog = view.querySelector('[role="dialog"]')
    expect(dialog?.querySelector('.status-pill')?.textContent).toBe('已完成')
    expect(dialog?.querySelector('.zodiac-task-detail__progress')).toBeNull()
    expect(view.textContent ?? '').not.toContain('最后进展')
    expect(view.textContent ?? '').not.toContain('有人在写')
  })

  it('终态记录上的 settled 监看：与现在逐字一致，不画「最后进展」', () => {
    const item = rowOf({ status: 'failed', monitor: monitor('settled') })
    const view = renderDrawer(detailOf(item))
    const dialog = view.querySelector('[role="dialog"]')
    expect(dialog?.querySelector('.status-pill')?.textContent).toBe('失败')
    expect(dialog?.querySelector('.zodiac-task-detail__progress')).toBeNull()
  })

  it('详情也不上屏内部标识', () => {
    // 用普通行：发稿详情页的「群」一行本来就画群名（那是业务内容），不在本条判据里。
    const item = rowOf({ monitor: monitor('stalled') })
    const text = renderDrawer(detailOf(item)).textContent ?? ''
    expect(text).not.toContain(WORK_KEY)
    expect(text).not.toContain(ROOM_ID)
    expect(text).not.toContain(GROUP_NAME)
  })
})

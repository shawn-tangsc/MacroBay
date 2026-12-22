// @vitest-environment happy-dom
/**
 * 验收 1 证据（B2b-2c）：同一夹具下，**迁移前的旧产品殿**（用例内自备的参照实现，
 * 按迁移前 `ZodiacHall` / `ZodiacHallCard` 的渲染口径）与**新壳殿**并排对比：
 * 角色顺序、各格状态、活动条行数、卡片行数逐项相等。
 *
 * 三处**有意差异**（架构师 2026-12-17 裁定 / 组件规范），在用例里显式写成例外：
 *  1. 丑牛事业部整组撤掉（按 §9.1 小弟不进殿、不按 owner 分组）：新殿不画该组；
 *  2. CSS 类名前缀 `zodiac-hall__*` → `agent-hall__*`（壳边界不出现产品词）；
 *  3. 抽屉关闭按钮由手写 `<button><svg>` 换成平台 `IconButton`。
 *
 * 本用例不留旧实现，只留「若新殿改坏了角色顺序/状态/条数/卡片数就会红」的并排断言。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, describe, expect, it } from 'vitest'

import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import type { WorkLogActivitySnapshot } from '@platform/agent-hall/read/workLogActivity'
import type { WorkLogListItem, WorkLogPage } from '@platform/agent-hall/read/workLogShapes'
import type { AgentHallFeedState } from './agentHallFeed'

import { AgentHall } from './AgentHall'
import { AgentHallContainer } from './AgentHallContainer'
import { hallCopyOf } from './text'
import { hallLeadActors, policyOf } from './roster'

const T = '2026-12-17T10:00:00.000Z'
const copy = hallCopyOf('zh-CN')

const ZODIAC_ORDER = ['rat', 'ox', 'tiger', 'rabbit', 'dragon', 'snake', 'horse', 'goat', 'monkey', 'rooster', 'dog', 'pig'] as const
const NAMES: Readonly<Record<string, string>> = {
  rat: '子鼠', ox: '丑牛', tiger: '寅虎', rabbit: '卯兔', dragon: '辰龙', snake: '巳蛇',
  horse: '午马', goat: '未羊', monkey: '申猴', rooster: '酉鸡', dog: '戌狗', pig: '亥猪'
}
const DISABLED = new Set(['zodiac-horse', 'zodiac-pig'])

const orderedRoster = [
  ...ZODIAC_ORDER.map((key, index) => ({
    agentId: `zodiac-${key}`,
    capabilityId: `cap-${key}`,
    role: 'lead' as const,
    title: { 'zh-CN': `${NAMES[key]} · 场所${index + 1}`, 'en-US': `${key} · place${index + 1}` },
    order: index + 1
  })),
  { agentId: 'deputy-ox', capabilityId: 'cap-ox', role: 'deputy' as const, ownerAgentId: 'zodiac-ox', title: { 'zh-CN': '铁角 · 场所', 'en-US': 'Deputy ox' }, order: 13 }
]
/** 故意打乱名册数组顺序：角色顺序只认各条的 `order`（新壳由名册派生排、旧参照自己排）。 */
const roster = [...orderedRoster].reverse()
const declarations = roster.map((entry) => ({
  actorKey: entry.agentId,
  enabled: !DISABLED.has(entry.agentId),
  payloadSchemaVersion: 1,
  eventKinds: ['work' as const],
  titleKeys: ['title.key'],
  detailRef: [],
  payload: { fields: [] }
}))
const projection: AgentHallProjection = { roster, fixedRoles: [], declarations, duty: { today: 4, lastAt: T, failed: 0 } }

function itemOf(seq: number, actorKey: string, status: WorkLogListItem['status'], at = T): WorkLogListItem {
  return {
    seq, workKey: `w:${seq}`, revision: 1, actorKey, moduleId: null, eventKind: 'work',
    status, titleKey: 'title.key', titleParams: {}, occurredAt: at, recordedAt: at,
    bodyState: 'ok', detailRef: {}
  }
}
const ACCOUNT_SENT_KEY = 'pages.intelligence.portal.dashboard.workLog.hall.accountSent'
const ACCOUNT_CONFLICT_KEY = 'pages.intelligence.portal.dashboard.workLog.hall.accountConflict'
const STATUS_KEYS: Readonly<Record<string, string>> = {
  succeeded: 'pages.intelligence.portal.dashboard.workLog.status.succeeded',
  running: 'pages.intelligence.portal.dashboard.workLog.status.running',
  failed: 'pages.intelligence.portal.dashboard.workLog.status.failed'
}
const PRODUCT_LABELS: Readonly<Record<string, string>> = {
  'pages.intelligence.portal.dashboard.workLog.status.succeeded': '已完成',
  'pages.intelligence.portal.dashboard.workLog.status.running': '进行中',
  'pages.intelligence.portal.dashboard.workLog.status.failed': '失败',
  [ACCOUNT_SENT_KEY]: '已发出',
  [ACCOUNT_CONFLICT_KEY]: '记录说失败（以账为准）'
}
const resolveProductLabel = (key: string): string => PRODUCT_LABELS[key] ?? key

/** 发帖单的账（旧参照自己按迁移前的 runConclusionOf / accountConflictOf 算，新殿读 verdict 贴上的通用字段）。 */
type LegacyAccount = Readonly<{ conclusion: 'ok' | 'partial'; conflict: boolean }>
const ACCOUNTS: Readonly<Record<string, LegacyAccount>> = {
  'askbot:post-1': { conclusion: 'ok', conflict: true },
  'askbot:post-2': { conclusion: 'ok', conflict: false }
}

const items: readonly WorkLogListItem[] = [
  itemOf(1, 'zodiac-rat', 'succeeded', '2026-12-17T09:00:00.000Z'),
  itemOf(2, 'zodiac-rat', 'running', '2026-12-17T10:00:00.000Z'),
  itemOf(3, 'zodiac-ox', 'running', '2026-12-17T10:00:00.000Z'),
  itemOf(4, 'deputy-ox', 'succeeded', '2026-12-17T09:00:00.000Z'),
  {
    ...itemOf(5, 'zodiac-snake', 'failed', '2026-12-17T11:00:00.000Z'),
    workKey: 'askbot:post-1',
    statusChip: { labelKey: STATUS_KEYS.succeeded!, tone: 'ok' },
    statusConflict: { labelKey: ACCOUNT_CONFLICT_KEY, tone: 'warn' },
    statusLine: { prefixLabelKey: ACCOUNT_SENT_KEY, detailLabelKey: ACCOUNT_CONFLICT_KEY }
  },
  {
    ...itemOf(6, 'zodiac-snake', 'succeeded', '2026-12-17T10:30:00.000Z'),
    workKey: 'askbot:post-2',
    statusChip: { labelKey: STATUS_KEYS.succeeded!, tone: 'ok' },
    statusLine: { prefixLabelKey: ACCOUNT_SENT_KEY }
  }
]
const activity: WorkLogActivitySnapshot = {
  revision: 1,
  items: [
    { workKey: 'run:zodiac-rat:1', actorKey: 'zodiac-rat', step: 'analyzing', startedAt: T, lastBeatAt: T, stalled: false },
    { workKey: 'run:deputy-ox:2', actorKey: 'deputy-ox', step: 'persisting', startedAt: T, lastBeatAt: T, stalled: false }
  ]
}
/** 状态条一格的状态词（迁移前 `ZodiacHall.tsx` 的四态）。 */
function legacyCellStatus(actor: { enabled: boolean; running: number; lastOccurredAt: string | null }): string {
  if (!actor.enabled) return '未启用'
  if (actor.running > 0) return '进行中'
  return actor.lastOccurredAt === null ? '' : '10:00'
}
function legacyCardStatus(status: string): string {
  return copy.status[status as keyof typeof copy.status] ?? status
}
function legacyConcludedStatus(item: WorkLogListItem): string {
  const account = ACCOUNTS[item.workKey]
  if (account === undefined) return item.status
  return account.conclusion === 'ok' || account.conclusion === 'partial' ? 'succeeded' : item.status
}
function legacyAccountLine(item: WorkLogListItem): string {
  const account = ACCOUNTS[item.workKey]
  if (account === undefined) return ''
  return account.conflict ? '已发出 · 记录说失败（以账为准）' : '已发出'
}

/** 迁移前殿的参照实现（只画并排对比关心的四处；类名沿用旧前缀）。 */
function LegacyHall(props: Readonly<{
  actors: ReadonlyArray<{ actorKey: string; shortTitle: string; enabled: boolean; running: number; lastOccurredAt: string | null }>
  items: readonly WorkLogListItem[]
  leadOf: (actorKey: string) => string | undefined
  activity: WorkLogActivitySnapshot
}>): React.ReactElement {
  const owned = props.items.map((item) => {
    const owner = props.leadOf(item.actorKey) ?? item.actorKey
    return owner === item.actorKey ? item : { ...item, actorKey: owner }
  })
  // 迁移前的排序：发生时刻倒序，同刻 seq 倒序；折叠（同 workKey 取 seq 最大）在排序之后。
  const sorted = owned.slice().sort((left, right) => {
    const at = Date.parse(left.occurredAt)
    const bt = Date.parse(right.occurredAt)
    if (Number.isFinite(at) && Number.isFinite(bt) && at !== bt) return bt - at
    return right.seq - left.seq
  })
  const latest = new Map<string, WorkLogListItem>()
  for (const item of sorted) {
    const prev = latest.get(item.workKey)
    if (prev === undefined || item.seq > prev.seq) latest.set(item.workKey, item)
  }
  return (
    <section className="zodiac-hall">
      <div className="zodiac-hall__status">
        {props.actors.map((actor) => (
          <button key={actor.actorKey} type="button" className="zodiac-hall__actor" data-actor={actor.actorKey}>
            <span className="zodiac-hall__actor-name">{actor.shortTitle}</span>
            <span className="zodiac-hall__actor-status">{legacyCellStatus(actor)}</span>
          </button>
        ))}
      </div>
      <div className="zodiac-hall__activity" role="list">
        {props.activity.items.map((entry) => (
          <span key={entry.workKey} className="zodiac-hall__activity-item" role="listitem" />
        ))}
      </div>
      <ol className="zodiac-hall__list">
        {[...latest.values()].map((item) => (
          <li key={item.workKey} data-actor={item.actorKey}>
            <button type="button" className="zodiac-hall__card">
              <span className="zodiac-hall__card-head">
                <span className="status-pill__label">{legacyCardStatus(legacyConcludedStatus(item))}</span>
              </span>
              {legacyAccountLine(item) === '' ? null : (
                <span className="zodiac-hall__card-account">{legacyAccountLine(item)}</span>
              )}
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}

let root: Root | undefined
let host: HTMLDivElement | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  document.body.innerHTML = ''
})

async function mount(el: React.ReactElement): Promise<HTMLDivElement> {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(el))
  return host
}

const policy = policyOf(roster)
const leadOf = (actorKey: string): string | undefined => policy.leadOf(actorKey)
const legacyActors = orderedRoster
  .filter((entry) => entry.role === 'lead')
  .map((entry) => ({
    actorKey: entry.agentId,
    shortTitle: (entry.title['zh-CN'].split(' · ')[0] ?? '').trim(),
    enabled: !DISABLED.has(entry.agentId),
    running: entry.agentId === 'zodiac-rat' ? 1 : 0,
    lastOccurredAt: entry.agentId === 'zodiac-rat' ? '2026-12-17T10:00:00.000Z' : null
  }))
const actors = hallLeadActors(roster, declarations, 'zh-CN').map((actor) => ({
  ...actor,
  running: actor.actorKey === 'zodiac-rat' ? 1 : 0,
  todayCount: 0,
  lastOccurredAt: actor.actorKey === 'zodiac-rat' ? '2026-12-17T10:00:00.000Z' : null
}))
const feed: AgentHallFeedState = {
  items, cursor: 4, status: 'ready', unreadable: false, pendingNewRecords: 0, cursorReset: false,
  activity, hasMore: false, olderCursor: null, loadingOlder: false
}

function extract(el: ParentNode) {
  return {
    cells: [...el.querySelectorAll('.agent-hall__actor')].map((node) => ({
      actor: node.getAttribute('data-actor'),
      status: node.querySelector('.agent-hall__actor-status')?.textContent ?? ''
    })),
    cards: [...el.querySelectorAll('.agent-hall__card-head')].map((node) => node.querySelector('.status-pill__label')?.textContent ?? ''),
    accountLines: [...el.querySelectorAll('.agent-hall__card-account')].map((node) => node.textContent ?? ''),
    cardCount: el.querySelectorAll('.agent-hall__card').length,
    activityCount: el.querySelectorAll('.agent-hall__activity-item').length
  }
}

function extractLegacy(el: ParentNode) {
  return {
    cells: [...el.querySelectorAll('.zodiac-hall__actor')].map((node) => ({
      actor: node.getAttribute('data-actor'),
      status: node.querySelector('.zodiac-hall__actor-status')?.textContent ?? ''
    })),
    cards: [...el.querySelectorAll('.zodiac-hall__card-head')].map((node) => node.querySelector('.status-pill__label')?.textContent ?? ''),
    accountLines: [...el.querySelectorAll('.zodiac-hall__card-account')].map((node) => node.textContent ?? ''),
    cardCount: el.querySelectorAll('.zodiac-hall__card').length,
    activityCount: el.querySelectorAll('.zodiac-hall__activity-item').length
  }
}

describe('验收 1：旧新殿同一夹具并排对比', () => {
  it('角色顺序、状态、活动条行数、卡片行数逐项相等（三处有意差异见文件头）', async () => {
    const legacyEl = await mount(createElement(LegacyHall, { actors: legacyActors, items, leadOf, activity }))
    const legacy = extractLegacy(legacyEl)
    await act(async () => root?.unmount())
    root = undefined
    host?.remove()

    const newEl = await mount(
      createElement(AgentHall, {
        feed,
        actors,
        activity,
        duty: projection.duty,
        detail: null,
        roster,
        declarations,
        language: 'zh-CN',
        copy,
        resolveText: resolveProductLabel,
        timeOf: () => '10:00',
        dayOf: () => '2026-12-17',
        onRetry: () => undefined,
        onLoadNewer: () => undefined,
        onLoadEarlier: () => undefined,
        hasMore: false,
        loadingEarlier: false,
        onOpen: () => undefined,
        leadOf
      })
    )
    const fresh = extract(newEl)
    expect(fresh.cells).toEqual(legacy.cells)
    expect(fresh.cards).toEqual(legacy.cards)
    expect(fresh.accountLines).toEqual(legacy.accountLines)
    expect(fresh.accountLines).toEqual(['已发出 · 记录说失败（以账为准）', '已发出'])
    expect(fresh.cardCount).toBe(legacy.cardCount)
    expect(fresh.activityCount).toBe(legacy.activityCount)
    // 有意差异 1：丑牛事业部整组不画（按 §9.1 撤掉；新殿无该组）。
    expect(newEl.textContent).not.toContain('事业部')
    // 有意差异 2：CSS 类名前缀改 agent-hall__*（新 DOM 不出现旧前缀）。
    expect(newEl.querySelector('[class*="zodiac-hall"]')).toBeNull()
  })

  it('有意差异 3：抽屉关闭按钮是平台 IconButton（壳里不写手写关闭按钮）', async () => {
    const el = await mount(
      createElement(AgentHallContainer, {
        resolveText: (key: string) => key,
        projection,
        client: {
          list: async () => ({ items, nextAfterSeq: 4, nextBeforeSeq: null, oldestSeq: 1, hasMore: false, cursorExpired: false }),
          detail: async () => ({ workKey: 'w:2', items: [items[1]!], bodyState: 'ok' as const }),
          activity: async () => activity,
          statusSummary: async () => [],
          completeness: async () => ({ cutoff: T, historical: 0, byActor: [] }),
          projection: async () => projection,
          stream: async () => [],
          copy: async (input) => input.requests.map(() => null)
        }
      })
    )
    await act(async () => {
      ;(el.querySelector('.agent-hall__card') as HTMLButtonElement).click()
    })
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    const close = document.querySelector('.agent-task-detail__head button')
    expect(close?.className).toContain('icon-button')
    expect(close?.getAttribute('aria-label')).toBe('关闭')
  })
})

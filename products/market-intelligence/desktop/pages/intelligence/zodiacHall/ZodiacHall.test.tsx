// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { WorkLogFeedState } from '../../../features/zodiac-hall/workLogFeed'
import { resolveProductTextKey } from '../../../shared/i18n/productTextKey'
import { workLogActors } from '../../../../contracts/workLogActors'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'
import { createOxDivisionMember, oxDivisionLastActionKeys } from '../../../../contracts/oxDivision'

const createdAt = '2026-12-10T00:00:00.000Z'
import type { WorkLogDetail, WorkLogListItem } from '../../../../service/intelligence/store/workLogReader'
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
    // 小弟的「最近一次动作」是存储那一侧给的键 + 参数（可见文案零字面量），一起守。
    for (const key of [...Object.values(HALL_TEXT_KEYS), ...Object.values(oxDivisionLastActionKeys)]) {
      expect(resolveProductTextKey('zh-CN', key), `中文缺键：${key}`).not.toBe('')
      expect(resolveProductTextKey('en-US', key), `英文缺键：${key}`).not.toBe('')
    }
  })
})

describe('占位符守卫：渲染结果里不许出现花括号占位（{count} 那类）', () => {
  it('殿的空态/值班条/列表渲染结果里 0 处 {xxx}', () => {
    // 真文案 + 真填参（render 的 resolveText 会按参数替换）。
    for (const duty of [null, { today: 1, lastAt: null, failed: 0 }] as const) {
      const view = render(idle(), { duty })
      expect(view.textContent, `duty=${duty === null ? 'null' : 'set'}`).not.toMatch(/\{[a-zA-Z]+\}/)
    }
  })
})

describe('12 格三态闭集：进行中 / 未启用 / 时间；没有「未记录」', () => {
  it('渲染结果里不出现「未记录」；每格状态只允许四种形态（时间 / 进行中 / 未启用 / 空）', () => {
    const actors = [
      { actorKey: 'zodiac-rat', lastOccurredAt: '2026-12-11T01:00:00Z', running: 0 },
      { actorKey: 'zodiac-ox', lastOccurredAt: null, running: 0 },
      { actorKey: 'zodiac-tiger', lastOccurredAt: null, running: 1 },
      { actorKey: 'zodiac-horse', lastOccurredAt: null, running: 0 }
    ] as never
    const view = render(idle(), { actors })
    expect(view.textContent).not.toContain('未记录')
    for (const cell of view.querySelectorAll('.zodiac-hall__actor')) {
      const status = cell.querySelector('.zodiac-hall__actor-status')?.textContent?.trim() ?? ''
      expect(status === '' || /^\d{2}:\d{2}$/.test(status) || /^\d{2}-\d{2}$/.test(status) || status === '进行中' || status === '未启用', `非法状态：${status}`).toBe(true)
    }
    // 状态不许省略：CSS 里不能再有把右槽裁掉的 max-width/ellipsis
    const css = readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/zodiacHall/zodiacHall.css'), 'utf8')
    expect(css).not.toContain('max-width: 62%')
  })
})

describe('回报维度只认 12 只主人：小弟记录以主人名义出现', () => {
  it('actorKey 是小弟 → 卡片 data-actor 是主人，标题也是主人', () => {
    const deputyItem = {
      seq: 1, workKey: 'run:deputy', revision: 1,
      actorKey: 'zodiac-monkey-fetch' as never, moduleId: null, eventKind: 'ai-action' as const,
      status: 'succeeded' as const, titleKey: HALL_TEXT_KEYS.title, titleParams: {},
      occurredAt: '2026-12-10T08:00:00.000Z', recordedAt: '2026-12-10T08:00:00.000Z',
      bodyState: 'ok' as const, detailRef: {}
    }
    const view = render(idle({ items: [deputyItem] }))
    const holder = view.querySelector('li[data-actor="zodiac-monkey"]')
    expect(holder, '小弟记录没有归到主人名下').not.toBeNull()
    const card = holder!.querySelector('.zodiac-hall__card')
    expect(card?.textContent).toContain('申猴')
    expect(card?.textContent).not.toContain('青尾')
  })
})

describe('12 格状态文字：今天 HH:MM、非今天 MM-DD，不写「最近」', () => {
  it('今天 → HH:MM；不是今天 → MM-DD；渲染结果里没有「最近」', () => {
    const nowIso = new Date().toISOString()
    const oldIso = '2026-12-09T13:33:00.000Z'
    const view = render(idle(), {
      actors: [
        { actorKey: 'zodiac-rat', lastOccurredAt: nowIso, running: 0 },
        { actorKey: 'zodiac-tiger', lastOccurredAt: oldIso, running: 0 },
        { actorKey: 'zodiac-ox', lastOccurredAt: null, running: 0 }
      ] as never,
      timeOf: (iso: string) => iso === nowIso ? '07:54' : '12-09 21:33',
      dateOf: (iso: string) => iso.slice(0, 10)
    })
    const rat = view.querySelector('[data-actor="zodiac-rat"] .zodiac-hall__actor-status')?.textContent?.trim()
    const tiger = view.querySelector('[data-actor="zodiac-tiger"] .zodiac-hall__actor-status')?.textContent?.trim()
    const ox = view.querySelector('[data-actor="zodiac-ox"] .zodiac-hall__actor-status')?.textContent?.trim()
    expect(rat).toBe('07:54')
    expect(tiger).toBe('12-09')
    expect(ox).toBe('')
    expect(view.textContent).not.toContain('最近')
    // 单行、不省略
    const css = readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/zodiacHall/zodiacHall.css'), 'utf8')
    expect(css).toContain('.zodiac-hall__actor-status { display: inline-flex')
    expect(css).toContain('white-space: nowrap; }')
    expect(css).not.toContain('max-width: 62%')
  })
})

describe('网格名字：每一格都渲染干支，不被状态挤掉', () => {
  it('有状态药丸+时刻的格子也有名字，且名字与右槽是不同容器', () => {
    const actors = [
      { actorKey: 'zodiac-rat', lastOccurredAt: '2026-12-11T01:00:00Z', running: 0 },
      { actorKey: 'zodiac-ox', lastOccurredAt: null, running: 0 },
      { actorKey: 'zodiac-dragon', lastOccurredAt: null, running: 1 }
    ] as never
    const view = render(idle(), { actors })
    const cells = [...view.querySelectorAll('.zodiac-hall__actor')]
    expect(cells.length).toBeGreaterThan(0)
    for (const cell of cells) {
      const name = cell.querySelector('.zodiac-hall__actor-name')
      const status = cell.querySelector('.zodiac-hall__actor-status')
      expect(name?.textContent ?? '', '某格名字是空的').not.toBe('')
      expect(status, '药丸应在独立的右槽容器里').not.toBeNull()
      expect(name === status).toBe(false)
    }
  })
})

describe('值班条：数字被替换成数值，拿不到写「—」', () => {
  it('有三个数时渲染「今日 N 条 / 失败 N 条」，不是「一 条」', () => {
    const view = render(idle(), { duty: { today: 7, lastAt: '2026-12-11T01:00:00Z', failed: 2 } })
    const text = view.textContent ?? ''
    expect(text).toMatch(/今日 7 条/)
    expect(text).toMatch(/失败 2 条/)
    expect(text).toMatch(/最近 09:00/)
  })

  it('有数时按稿两行：左三数、右用量 + 收起；收起后 12 格不渲染、读屏也不念', () => {
    const view = render(idle(), { duty: { today: 7, lastAt: '2026-12-11T01:00:00Z', failed: 2 }, usage: '41.2 万' })
    expect(view.querySelectorAll('.zodiac-hall__dutybar')).toHaveLength(1)
    expect(view.querySelector('.zodiac-hall__duty')?.textContent).toMatch(/今日 7 条/)
    expect(view.querySelector('.zodiac-hall__usage')?.textContent).toContain('41.2 万')
    const toggle = view.querySelector<HTMLButtonElement>('.zodiac-hall__collapse')!
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(view.querySelectorAll('.zodiac-hall__status')).toHaveLength(1)
    act(() => toggle.click())
    expect(view.querySelectorAll('.zodiac-hall__status')).toHaveLength(0)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toBe('展开')
    act(() => toggle.click())
    expect(view.querySelectorAll('.zodiac-hall__status')).toHaveLength(1)
  })

  it('没有数据时整条值班条不显示（不拼「今日 — 条」这种半截字）', () => {
    const view = render(idle(), { duty: null })
    expect(view.textContent).not.toContain('祖师爷值班')
  })
})

describe('十二生肖殿视图（真文案）', () => {
  it('午马与亥猪是「未启用」，不是「没记录」', () => {
    const view = render(idle(), {
      actors: [{ actorKey: 'zodiac-horse', lastOccurredAt: null, running: 0 }, { actorKey: 'zodiac-pig', lastOccurredAt: null, running: 0 }]
    })
    const horse = view.querySelector('[data-actor="zodiac-horse"]')
    expect(horse?.textContent).toContain(t(HALL_TEXT_KEYS.disabled))
    expect(horse?.textContent).not.toContain('未记录')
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

  it('卡片第三行用 list 读口的 recordCount / ruleTrigger，不拿 revision 冒充条数', () => {
    const withMeta = { ...action('run:meta', 'zodiac-rabbit', 9), recordCount: 3, ruleTrigger: '恐惧贪婪越线' }
    const view = render(idle({ items: [withMeta] }))
    const text = view.textContent ?? ''
    expect(text).toContain('3 条记录')
    expect(text).toContain('触发规则：恐惧贪婪越线')
    expect(text).not.toContain('9 条记录')
    // 没有字段就不画（不编数字）
    const bare = render(idle({ items: [action('run:bare', 'zodiac-rabbit', 9)] }))
    expect(bare.querySelector('.zodiac-hall__card-foot'), '没有字段却画了第三行').toBeNull()
  })

  it('列表只有卡片形态：任何 .zodiac-hall__row 都必须带 card 类（旧平铺行再出现即红）', () => {
    const view = render(idle({ items: [...ox, rabbit] }))
    const rows = [...view.querySelectorAll('.zodiac-hall__row')]
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.classList.contains('zodiac-hall__card'), '旧平铺行还在渲染').toBe(true)
    }
    // 外层是日期分组的卡片（这条记录属于 2026-12-10）。
    expect(view.querySelectorAll('.zodiac-hall__day')).toHaveLength(1)
    expect(view.querySelector('.zodiac-hall__day-title')?.textContent).toBe('2026-12-10')
  })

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
        createOxDivisionMember({ memberId: 'm-idle', name: '取证员甲', duty: '补共识', createdAt, status: 'idle' }),
        createOxDivisionMember({ memberId: 'm-working', name: '取证员乙', duty: '补时刻', createdAt, status: 'working',
          lastActionAt: '2026-12-10T09:00:00.000Z', lastActionKey: oxDivisionLastActionKeys.done }),
        createOxDivisionMember({ memberId: 'm-done', name: '取证员丙', duty: '补官网', createdAt, status: 'done',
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

  it('④ 已归档的小弟收进「已归档」折叠区、灰行显示，不是删掉（改成删除即红）', () => {
    const view = render(idle({ items: [rabbit] }), {
      divisionMembers: [
        createOxDivisionMember({ memberId: 'm-live', name: '在用的', duty: '补时刻', createdAt }),
        createOxDivisionMember({ memberId: 'm-old', name: '归档的', duty: '补共识', createdAt,
          status: 'archived', archivedAt: '2026-12-10T01:00:00.000Z',
          lastActionAt: '2026-11-01T01:00:00.000Z' })
      ]
    })
    const division = view.querySelector('[data-division="ox"]')!
    // 在用的那条还在小弟列表里；归档的那条不在「在用」列表。
    const liveMembers = [...division.querySelectorAll('.zodiac-hall__member')]
      .filter((row) => !row.classList.contains('zodiac-hall__member--archived'))
    expect(liveMembers.map((row) => row.getAttribute('data-member'))).toEqual(['m-live'])
    // 归档区存在、标题走文案键、行是灰的（样式钩子），而且**还在 DOM 里**。
    const archived = division.querySelector('[data-archived="ox"]')
    expect(archived).not.toBeNull()
    expect(archived!.textContent).toContain(t(HALL_TEXT_KEYS.oxDivisionArchived, { count: 1 }).split(' · ')[0]!)
    const row = archived!.querySelector('.zodiac-hall__member--archived')
    expect(row).not.toBeNull()
    expect(row!.getAttribute('data-member')).toBe('m-old')
    expect(row!.textContent).toContain('归档的')
    expect(row!.textContent).toContain(t(HALL_TEXT_KEYS.oxDivisionStatusArchived))
    // 小组里没有归档条目时整块不渲染（不铺空态）。
    const noArchive = render(idle({ items: [rabbit] }), { divisionMembers: [liveMembers.length ? createOxDivisionMember({ memberId: 'm-live', name: '在用的', duty: '补时刻', createdAt }) : createOxDivisionMember({ memberId: 'm-x', name: 'x', duty: 'y', createdAt })] })
    expect(noArchive.querySelector('[data-archived="ox"]')).toBeNull()
  })

  it('组里当天空了就写一行「今天没有动作」，没有小弟写「还没有小弟」', () => {
    const view = render(idle({ items: [rabbit] }))
    const division = view.querySelector('[data-division="ox"]')!
    expect(division.textContent).toContain(t(HALL_TEXT_KEYS.oxDivisionNoActions))
    expect(division.textContent).toContain(t(HALL_TEXT_KEYS.oxDivisionNoMembers))
  })

  it('已放弃的小弟有自己的状态词，不混成「待命」', () => {
    const view = render(idle({ items: [rabbit] }), {
      divisionMembers: [createOxDivisionMember({ memberId: 'm-gave-up', name: '放弃的', duty: '补共识', createdAt,
        status: 'abandoned', attempts: 6, lastActionKey: oxDivisionLastActionKeys.gaveUp,
        lastActionParams: { attempts: 6 }, lastActionAt: '2026-12-10T09:00:00.000Z' })]
    })
    const row = view.querySelector('[data-member="m-gave-up"]')!
    expect(row.textContent).toContain(t(HALL_TEXT_KEYS.oxDivisionStatusAbandoned))
    expect(row.textContent).toContain(t(oxDivisionLastActionKeys.gaveUp, { attempts: 6 }))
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

/**
 * 殿那一行的正文（用户 2026-12-11）：解读出稿的行展开要能看到那段解读。
 * 正文从明细表读回来（`detail.body`），日志里只有指针——所以这里只钉「给了就画、没给就不画」。
 */
describe('殿抽屉：解读那一行能读到正文', () => {
  const item = (over: Partial<WorkLogListItem> = {}): WorkLogListItem => ({
    seq: 1, workKey: 'interpretation:E.RELEASE.2026-M11', revision: 1, actorKey: 'zodiac-ox',
    moduleId: 'market-intelligence', eventKind: 'ai-action', status: 'succeeded',
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.ox.aiAction', titleParams: {},
    occurredAt: '2026-12-10T20:50:15.422Z', recordedAt: '2026-12-10T20:50:15.422Z',
    bodyState: 'ok', detailRef: {}, ...over
  } as WorkLogListItem)

  const detailOf = (over: Partial<WorkLogDetail> = {}): WorkLogDetail => ({
    workKey: 'interpretation:E.RELEASE.2026-M11', items: [item()], bodyState: 'ok', ...over
  } as WorkLogDetail)

  it('有正文 → 抽屉里画出来（57/70 字那段就是读者要看的）', () => {
    const view = render(idle(), { detail: detailOf({ body: { text: '美国11月CPI季调后环比为-0.1%，与预期一致。' } }) })
    expect(view.textContent).toContain('美国11月CPI季调后环比为-0.1%')
  })

  it('没有正文 → 不画空段落（读不到不是「没有」）', () => {
    const view = render(idle(), { detail: detailOf() })
    expect(view.querySelector('.zodiac-hall__drawer-body')).toBeNull()
  })
})

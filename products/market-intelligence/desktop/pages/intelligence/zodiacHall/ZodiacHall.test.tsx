// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { WorkLogFeedState } from '../../../features/zodiac-hall/workLogFeed'
import { resolveProductTextKey } from '../../../shared/i18n/productTextKey'
import { workLogActors } from '../../../../contracts/workLogActors'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'
import { createOxDivisionMember, oxDivisionLastActionKeys } from '../../../../contracts/oxDivision'

const createdAt = '2026-12-10T00:00:00.000Z'
import type { WorkLogDetail, WorkLogListItem } from '../../../../service/intelligence/store/workLogReader'
import { workLogText } from '../../../shared/i18n/text/pages/workLog'
import { HALL_TEXT_KEYS, ZodiacHall } from './ZodiacHall'
import { HALL_USAGE_KEYS, formatTokenCount, tokenTotal } from './zodiacHallUsage'
import { HALL_ANALYSIS_KEYS } from './zodiacHallAnalysis'
import { mergeWorkLogItems } from '../../../features/zodiac-hall/workLogFeed'

/**
 * 殿页面（S4）的**视图**判据。文案一律走真 `productText`——上一版这里自造了一张假表，
 * 于是「页面上一个字都没有」时用例照样绿（签字单 A2）。现在断言的是读者真会看到的那句话。
 */
beforeEach(() => { globalThis.localStorage?.clear() })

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
    for (const key of [...Object.values(HALL_TEXT_KEYS), ...Object.values(HALL_USAGE_KEYS), ...Object.values(HALL_ANALYSIS_KEYS), ...Object.values(oxDivisionLastActionKeys)]) {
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

describe('殿上行：对象写进标题、摘要占第二行（Chief 2026-12-11）', () => {
  const goatItem = (extra: Record<string, unknown> = {}) => ({
    seq: 1, workKey: 'run:goat', revision: 1,
    actorKey: 'zodiac-goat' as never, moduleId: null, eventKind: 'ai-action' as const,
    status: 'succeeded' as const,
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.goat.aiAction',
    titleParams: { object: '稳定币 7 日净流 · -12.0 亿' },
    occurredAt: '2026-12-11T08:00:00.000Z', recordedAt: '2026-12-11T08:00:00.000Z',
    bodyState: 'ok' as const, detailRef: {}, ...extra
  })

  it('对象插进标题：卡面读得出「未羊 · 资金账房 · 稳定币 7 日净流 · -12.0 亿」', () => {
    const view = render(idle({ items: [goatItem()] as never }))
    const card = view.querySelector('li[data-actor="zodiac-goat"] .zodiac-hall__card')
    expect(card?.textContent).toContain('稳定币 7 日净流 · -12.0 亿')
  })

  it('摘要占第二行：payload 里的那句话上屏', () => {
    const view = render(idle({ items: [goatItem({ summary: '读数：稳定币总量 2.82 万亿，7 日 -12.0 亿\n资金面：在收紧（池子在缩）' })] as never }))
    const note = view.querySelector('.zodiac-hall__card-note')
    expect(note?.textContent).toContain('读数：稳定币总量 2.82 万亿')
    expect(note?.textContent).toContain('资金面：在收紧（池子在缩）')
  })

  it('旧行没有摘要：不画占位、不留空行', () => {
    const view = render(idle({ items: [goatItem()] as never }))
    expect(view.querySelector('.zodiac-hall__card-note')).toBeNull()
  })

  it('同一条摘要只画一次：两条线各加过一行，重复会读成两遍', () => {
    const summary = '读数：稳定币总量 2.82 万亿'
    const view = render(idle({ items: [goatItem({ summary })] as never }))
    const card = view.querySelector('li[data-actor="zodiac-goat"] .zodiac-hall__card')
    // split 后 2 段 = 恰好出现一次。
    expect(card?.textContent?.split(summary).length ?? 0).toBe(2)
  })
})

describe('播报行第三行：期次 · 发布日 · 摘要（Chief 2026-12-11）', () => {
  const fullParams = {
    trigger: 'calendar-broadcast', object: 'CPI 年率 · 美国', period: '2026-11 期', releasedOn: '12-10 发布'
  }
  const oxItem = (titleParams: Record<string, unknown> = fullParams, extra: Record<string, unknown> = {}) => ({
    seq: 2, workKey: 'broadcast:2026-12-10T13:30:00.000Z:manual', revision: 1,
    actorKey: 'zodiac-ox' as const, moduleId: 'macro-calendar', eventKind: 'ai-action' as const,
    status: 'succeeded' as const,
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.ox.aiAction',
    titleParams, occurredAt: '2026-12-10T13:30:00.000Z', recordedAt: '2026-12-10T13:30:00.000Z',
    bodyState: 'ok' as const, detailRef: {}, summary: '预期 3.7% · 待公布', ...extra
  })
  const lineOf = (view: HTMLElement): string | null => view.querySelector('.zodiac-hall__card-broadcast')?.textContent ?? null

  it('三槽一条数据行；摘要已经在这一行里，不再画普通摘要行', () => {
    const view = render(idle({ items: [oxItem()] as never }))
    expect(lineOf(view)).toBe('2026-11 期 · 12-10 发布 · 预期 3.7% · 待公布')
    expect(view.querySelector('.zodiac-hall__card-note')).toBeNull()
  })

  it('缺期次：只印发布日与摘要，不留空的「·」', () => {
    const view = render(idle({ items: [oxItem({ trigger: 'calendar-broadcast', object: 'CPI 年率 · 美国', releasedOn: '12-10 发布' })] as never }))
    expect(lineOf(view)).toBe('12-10 发布 · 预期 3.7% · 待公布')
  })

  it('缺发布日：期次与摘要照印', () => {
    const view = render(idle({ items: [oxItem({ trigger: 'calendar-broadcast', object: 'CPI 年率 · 美国', period: '2026-11 期' })] as never }))
    expect(lineOf(view)).toBe('2026-11 期 · 预期 3.7% · 待公布')
  })

  it('缺摘要：整行不渲染，期次与发布日不单独成行，也不退回普通摘要行', () => {
    const view = render(idle({ items: [oxItem(fullParams, { summary: undefined })] as never }))
    expect(lineOf(view)).toBeNull()
    expect(view.querySelector('.zodiac-hall__card-note')).toBeNull()
  })

  it('普通行（没有期次/发布日）不走这条数据行', () => {
    const view = render(idle({ items: [oxItem({ trigger: 'calendar-broadcast', object: 'CPI 年率 · 美国' })] as never }))
    expect(lineOf(view)).toBeNull()
    expect(view.querySelector('.zodiac-hall__card-note')?.textContent).toBe('预期 3.7% · 待公布')
  })

  it('计算值：11px 单行；三槽与缺槽两种行高相等（差 0）', () => {
    const style = document.createElement('style')
    style.textContent = readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/zodiacHall/zodiacHall.css'), 'utf8')
    document.head.append(style)
    try {
      const view = render(idle({ items: [
        oxItem(),
        oxItem({ trigger: 'calendar-broadcast', object: 'CPI 年率 · 美国', releasedOn: '12-10 发布' },
          { seq: 3, workKey: 'broadcast:2026-12-10T13:30:00.000Z:retry' })
      ] as never }))
      const lines = [...view.querySelectorAll('.zodiac-hall__card-broadcast')]
      expect(lines).toHaveLength(2)
      const [full, partial] = lines.map((node) => getComputedStyle(node))
      expect(full?.fontSize).toBe('11px')
      expect(full?.whiteSpace).toBe('nowrap')
      // 行高是这一行的计算值：槽位缺不缺都不变（差 0），也不折成两行。
      expect(full?.lineHeight).not.toBe('')
      expect(full?.lineHeight).toBe(partial?.lineHeight)
    } finally { style.remove() }
  })
})

describe('回报维度只认 12 只主人：小弟记录以主人名义出现', () => {
  it('actorKey 是小弟 → 卡片 data-actor 是主人，标题也是主人', () => {
    const deputyItem = {
      seq: 1, workKey: 'run:deputy', revision: 1,
      actorKey: 'zodiac-monkey-fetch' as never, moduleId: null, eventKind: 'ai-action' as const,
      status: 'succeeded' as const, titleKey: HALL_TEXT_KEYS.title, titleParams: {},
      // 一行要有可汇报的内容才进列表（用户 2026-12-12）：夹具按真实行给一句摘要。
      summary: '取回一条新闻原文与判定',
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

describe('12 格可点筛选 + 内部标识不上屏 + 加载更早在最后', () => {
  const mk = (seq: number, actorKey: WorkLogListItem['actorKey'], occurredAt: string, extra: Record<string, unknown> = {}): WorkLogListItem => ({
    seq, workKey: `run:${String(seq)}`, revision: 1, actorKey, moduleId: null,
    eventKind: 'ai-action' as const, status: 'succeeded' as const, titleKey: HALL_TEXT_KEYS.title,
    titleParams: {}, summary: '一条记录摘要', occurredAt, recordedAt: occurredAt, bodyState: 'ok' as const, detailRef: {}, ...extra
  }) as WorkLogListItem
  const actors = [
    { actorKey: 'zodiac-rat', lastOccurredAt: null, running: 0 },
    { actorKey: 'zodiac-ox', lastOccurredAt: null, running: 0 }
  ] as never

  it('点第 1 格只显示该角色、aria-pressed=true；再点恢复；换格切换且仍按日期分组', () => {
    const view = render(idle({ items: [
      mk(1, 'zodiac-rat', '2026-12-10T08:00:00.000Z'),
      mk(2, 'zodiac-ox', '2026-12-11T08:00:00.000Z')
    ] }), { actors })
    const cells = () => [...view.querySelectorAll<HTMLButtonElement>('button.zodiac-hall__actor')]
    const cardActors = () => [...view.querySelectorAll('li[data-actor]')].map((li) => li.getAttribute('data-actor'))
    // 12-11 那条比 12-10 新 → 按发生时刻倒序，新的一天在前（2026-12-11 用户口径）。
    expect(cardActors()).toEqual(['zodiac-ox', 'zodiac-rat'])

    act(() => cells()[0]!.click())
    expect(cells()[0]!.getAttribute('aria-pressed')).toBe('true')
    expect(cardActors()).toEqual(['zodiac-rat'])
    expect(view.querySelectorAll('.zodiac-hall__day')).toHaveLength(1)

    act(() => cells()[0]!.click())
    expect(cells()[0]!.getAttribute('aria-pressed')).toBe('false')
    expect(cardActors()).toEqual(['zodiac-ox', 'zodiac-rat'])

    act(() => cells()[1]!.click())
    expect(cells()[1]!.getAttribute('aria-pressed')).toBe('true')
    expect(cardActors()).toEqual(['zodiac-ox'])
  })

  it('卡片不印内部标识；规则码不是人话就不显示那一行', () => {
    const view = render(idle({ items: [
      mk(3, 'zodiac-monkey', '2026-12-11T08:00:00.000Z', { ruleTrigger: 'signal.news-sentiment.strong-story' })
    ] }), { actors })
    expect(view.textContent).not.toMatch(/broadcast:|askbot:|signal\.|· #/)
    expect(view.querySelector('.zodiac-hall__card-foot')).toBeNull()
  })

  it('「加载更早」是列表最后一个元素（后面没有卡片）', () => {
    const view = render(idle({ items: [mk(4, 'zodiac-rat', '2026-12-10T08:00:00.000Z')] }), { actors })
    const earlier = view.querySelector('.zodiac-hall__earlier')
    expect(earlier).not.toBeNull()
    let sibling = earlier!.parentElement!.lastElementChild
    while (sibling !== null && sibling !== earlier) {
      expect(sibling.classList.contains('zodiac-hall__card')).toBe(false)
      sibling = sibling.previousElementSibling
    }
  })
})

describe('缺内容时不渲染标题行（用户 2026-12-11：不写「没有记录内容」这种空话）', () => {
  it('标题参数占位 → 标题行整行不出现', () => {
    const item = {
      seq: 1, workKey: 'run:empty-summary', revision: 1, actorKey: 'zodiac-rat' as const, moduleId: null,
      eventKind: 'ai-action' as const, status: 'succeeded' as const, titleKey: HALL_TEXT_KEYS.duty,
      titleParams: { today: '对象未提供' }, occurredAt: '2026-12-11T08:00:00.000Z',
      recordedAt: '2026-12-11T08:00:00.000Z', bodyState: 'ok' as const, detailRef: {}
    }
    const view = render(idle({ items: [item] }))
    const titleNode = view.querySelector('.zodiac-hall__card-title')
    expect(titleNode).toBeNull()
    expect(view.textContent ?? '').not.toContain('没有记录内容')
    expect(view.textContent ?? '').not.toContain('对象未提供')
  })
})

describe('第二行摘要只认真摘要：有才画、缺席不留槽（界面 2026-12-11 签）', () => {
  const item = (extra: Record<string, unknown> = {}): WorkLogListItem => ({
    seq: 1, workKey: 'run:rooster', revision: 1, actorKey: 'zodiac-rooster' as never, moduleId: null,
    eventKind: 'ai-action' as const, status: 'succeeded' as const,
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.rooster.aiAction',
    titleParams: { object: '16:00 开盘 · BTC/ETH' },
    occurredAt: '2026-12-11T08:00:00.000Z', recordedAt: '2026-12-11T08:00:00.000Z',
    bodyState: 'ok' as const, detailRef: {}, ...extra
  }) as WorkLogListItem

  it('有摘要：标题一行 + 摘要一行，摘要原样上屏', () => {
    const view = render(idle({ items: [item({ summary: '过去 8 小时 BTC −1.2%。\n持仓减 1.8%，是去杠杆不是新空。' })] }))
    // 卡片头已写「酉鸡 · 开盘钟楼」，标题行只留动作与对象（用户 2026-12-11：名字不许重复两遍）。
    expect(view.querySelector('.zodiac-hall__card-title')?.textContent).toContain('16:00 开盘 · BTC/ETH')
    expect(view.querySelector('.zodiac-hall__card-title')?.textContent).not.toContain('开盘钟楼')
    expect(view.querySelector('.zodiac-hall__card-note')?.textContent).toContain('过去 8 小时 BTC −1.2%。')
  })

  it('没有摘要：整行不渲染，不留空槽', () => {
    const view = render(idle({ items: [item()] }))
    // 卡片头已写「酉鸡 · 开盘钟楼」，标题行只留动作与对象（用户 2026-12-11：名字不许重复两遍）。
    expect(view.querySelector('.zodiac-hall__card-title')?.textContent).toContain('16:00 开盘 · BTC/ETH')
    expect(view.querySelector('.zodiac-hall__card-title')?.textContent).not.toContain('开盘钟楼')
    expect(view.querySelector('.zodiac-hall__card-note')).toBeNull()
  })
})

describe('殿里没有「丑牛事业部」（设计稿没有这块，2026-12-11 用户指出）', () => {
  it('不渲染事业部分组；丑牛记录按日期卡片、以「丑牛」名义出现', () => {
    const ox = {
      seq: 3, workKey: 'run:ox', revision: 1, actorKey: 'zodiac-ox' as const, moduleId: null,
      eventKind: 'ai-action' as const, status: 'succeeded' as const, titleKey: HALL_TEXT_KEYS.title,
      titleParams: {}, occurredAt: '2026-12-10T08:00:00.000Z', recordedAt: '2026-12-10T08:00:00.000Z',
      bodyState: 'ok' as const, detailRef: {}, recordCount: 1
    }
    const view = render(idle({ items: [ox] }))
    expect(view.textContent).not.toContain('丑牛事业部')
    expect(view.querySelector('[data-division="ox"]')).toBeNull()
    const card = view.querySelector('li[data-actor="zodiac-ox"] .zodiac-hall__card')
    expect(card, '丑牛记录没有按主人出现在卡片里').not.toBeNull()
    expect(card!.textContent).toContain('丑牛')
    expect(card!.textContent).not.toMatch(/actual|consensus|待命/)
    // 小弟/实例名不出现在列表与 12 格（用户口径：只看 12 只主人）。
    for (const name of ['青尾', '墨尾', '铁角', '弯角', '牧角', '野角']) {
      expect(view.textContent, `${name} 不该出现在殿列表`).not.toContain(name)
    }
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
    const collapsedToggle = view.querySelector<HTMLButtonElement>('.zodiac-hall__collapse')!
    expect(collapsedToggle.getAttribute('aria-expanded')).toBe('false')
    expect(collapsedToggle.textContent).toBe('展开')
    act(() => collapsedToggle.click())
    expect(view.querySelectorAll('.zodiac-hall__status')).toHaveLength(1)
  })

  it('读不到时：兜底句「值班数据读不到」+ 重试，不拼半截字', () => {
    const view = render(idle(), { duty: null })
    expect(view.textContent).toContain('值班数据读不到')
    expect(view.textContent).not.toMatch(/今日 \d+ 条/)
    expect([...view.querySelectorAll('button')].some((b) => b.textContent === '重试')).toBe(true)
  })
})

describe('十二生肖殿视图（真文案）', () => {
  it('午马与亥猪是「未启用」，不是「没记录」', () => {
    const view = render(idle(), {
      actors: [
        { actorKey: 'zodiac-horse', lastOccurredAt: null, running: 0, todayCount: 0, lastReport: null },
        { actorKey: 'zodiac-pig', lastOccurredAt: null, running: 0, todayCount: 0, lastReport: null }
      ]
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

  it('内容槽按类型分派：没注册的类型只显示空态，不硬套别的字段', () => {
    const unregistered = { ...detailOf(), items: [{ ...detailOf().items[0]!, actorKey: 'test-unregistered' }] } as never
    const view = render(idle(), { detail: unregistered })
    expect(view.textContent).toContain('这类任务还没有详情内容')
    expect(view.querySelector('.zodiac-hall__fields')).toBeNull()
  })

  it('没有正文 → 写一句人话（不印状态码、不画空段落）', () => {
    const view = render(idle(), { detail: detailOf() })
    const body = view.querySelector('.zodiac-hall__drawer-body')
    expect(body?.textContent).toContain('这一块结构未知')
    expect(view.textContent).not.toMatch(/\bexpired\b|\bunknown\b/)
  })
})

describe('殿列表顺序：跨日期与组内都是最新在上（用户 2026-12-11）', () => {
  const entry = (over: Partial<WorkLogListItem>): WorkLogListItem => ({
    seq: 1, workKey: 'run:x', revision: 1, actorKey: 'zodiac-monkey',
    moduleId: 'market-intelligence', eventKind: 'ai-action', status: 'succeeded',
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.monkey.aiAction', titleParams: {},
    summary: '一条记录摘要',
    occurredAt: '2026-12-11T11:46:00.000Z', recordedAt: '2026-12-11T11:46:00.000Z',
    bodyState: 'ok', detailRef: {}, ...over
  } as WorkLogListItem)

  it('较新日期组在前、组内时间由新到旧、「加载更早」在最后', () => {
    // 故意乱序喂进来：跨两天 + 同日三个时刻 + 同 workKey 两个 revision。
    const items = [
      entry({ seq: 1, workKey: 'run:old-day', occurredAt: '2026-12-09T06:03:00.000Z' }),
      entry({ seq: 4, workKey: 'run:early', occurredAt: '2026-12-11T11:16:00.000Z' }),
      entry({ seq: 5, workKey: 'run:late', occurredAt: '2026-12-11T11:46:00.000Z' }),
      entry({ seq: 3, workKey: 'run:late', revision: 1, occurredAt: '2026-12-11T11:46:00.000Z' }),
      entry({ seq: 6, workKey: 'run:mid', occurredAt: '2026-12-11T11:32:00.000Z' })
    ]
    // 折叠在进料侧做（同 workKey 只留最大 revision），顺序不许被折叠改变。
    const folded = mergeWorkLogItems([], items)
    expect(folded.filter((item) => item.workKey === 'run:late')).toHaveLength(1)
    const view = render(
      { items: folded, cursor: 6, status: 'ready', unreadable: false, pendingNewRecords: 0, cursorReset: false, activity: null },
      { timeOf: (iso: string) => iso.slice(11, 16) }
    )
    const days = [...view.querySelectorAll('.zodiac-hall__day-title')].map((node) => node.textContent)
    // 日期分组：今天（12-11）在最上，越早越往下。
    expect(days[0]).toContain('12-11')
    expect(days[1]).toContain('12-09')
    // 组内：11:46 → 11:32 → 11:16（同 workKey 两条只留最新 revision，且不打乱顺序）。
    const firstDay = view.querySelectorAll('.zodiac-hall__day')[0]!
    const times = [...firstDay.querySelectorAll('.zodiac-hall__card-time')].map((node) => node.textContent)
    expect(times).toEqual(['11:46', '11:32', '11:16'])
    // 「加载更早」在所有卡片之后。
    const earlier = [...view.querySelectorAll('button')].find((node) => (node.textContent ?? '').includes('加载更早'))
    expect(earlier).toBeDefined()
    const cards = [...view.querySelectorAll('.zodiac-hall__card')]
    expect(cards.at(-1)!.compareDocumentPosition(earlier!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('卡片两行：第一行「干支 · 场所 · 动作」、第二行「句式 + 对象」（用户 2026-12-11）', () => {
  const ACTORS = ['rat', 'ox', 'tiger', 'rabbit', 'dragon', 'snake', 'horse', 'goat', 'monkey', 'rooster', 'dog', 'pig'] as const

  it('词表齐全：12 只 × 中英 各一条动作；第二行共用一条句式，带 {object}', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      const text = workLogText[language] as { hall: { action: Record<string, string>, subject: string } }
      for (const actor of ACTORS) {
        expect(text.hall.action[actor], `${language} action.${actor}`).toBeTruthy()
      }
      // 第二行只说对象（用户 2026-12-12）：十二只共用这一条，不许再按角色分叉成 12 句。
      expect(text.hall.subject, `${language} subject`).toContain('{object}')
    }
  })

  it('第一行三段齐全（干支 · 场所 · 动作），第二行只有对象，不再重复动作词', () => {
    const item = {
      seq: 1, workKey: 'trigger:mi-ledger-1', revision: 1, actorKey: 'zodiac-monkey',
      moduleId: 'market-intelligence', eventKind: 'ai-action', status: 'succeeded',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.monkey.aiAction',
      titleParams: { object: '股票 | 惠誉：美联储加息暂停未必利好股市' },
      occurredAt: '2026-12-11T13:00:00.000Z', recordedAt: '2026-12-11T13:00:00.000Z',
      bodyState: 'ok', detailRef: {}
    } as WorkLogListItem
    const view = render({
      items: [item], cursor: 1, status: 'ready', unreadable: false,
      pendingNewRecords: 0, cursorReset: false, activity: null
    })
    const head = view.querySelector('.zodiac-hall__card-who')?.textContent ?? ''
    expect(head).toBe('申猴 · 情报黑市 · 新闻分析')
    const subject = view.querySelector('.zodiac-hall__card-title')?.textContent ?? ''
    // 第二行只放对象（用户 2026-12-12）：动作已经在头行，句子里不再说一遍。
    expect(subject).toBe('「股票 | 惠誉：美联储加息暂停未必利好股市」')
    for (const old of ['写帖', '进行情报研判', '规则触发']) {
      expect(view.textContent ?? '', old).not.toContain(old)
    }
  })

  it('没有对象：第二行整行不渲染；连摘要也没有时这一行不进列表', () => {
    const item = {
      seq: 2, workKey: 'trigger:mi-ledger-2', revision: 1, actorKey: 'zodiac-monkey',
      moduleId: 'market-intelligence', eventKind: 'ai-action', status: 'succeeded',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.monkey.aiAction', titleParams: {},
      occurredAt: '2026-12-11T13:01:00.000Z', recordedAt: '2026-12-11T13:01:00.000Z',
      bodyState: 'ok', detailRef: {}
    } as WorkLogListItem
    const view = render({
      items: [item], cursor: 2, status: 'ready', unreadable: false,
      pendingNewRecords: 0, cursorReset: false, activity: null
    })
    // 纯空行（无对象、无摘要、无记录）：整行不出现，不给读者看「谁 · 动作 + 已完成」。
    expect(view.querySelector('li[data-actor="zodiac-monkey"]')).toBeNull()
  })
})

describe('殿列表：一行一个运行，只读动作 / 对象 / 结果（用户 2026-12-12）', () => {
  const monkeyItem = (over: Record<string, unknown> = {}) => ({
    seq: 10,
    workKey: 'trigger:mi-ledger-news-1',
    revision: 1,
    actorKey: 'zodiac-monkey' as const,
    moduleId: 'news-sentiment',
    eventKind: 'ai-action' as const,
    status: 'succeeded' as const,
    titleKey: workLogText['zh-CN'].title.monkey.aiAction,
    titleParams: { object: '参议院即将在停摆期限前数小时审议资金法案' },
    occurredAt: '2026-12-11T15:29:20.000Z',
    recordedAt: '2026-12-11T15:29:20.000Z',
    bodyState: 'ok' as const,
    detailRef: {},
    summary: '中性 · 强度 3/5 · 政府资金延续至3月19日但未通过全面拨款法案',
    ...over
  })

  it('三行各就各位：动作 / 「对象」 / 结果，且不再重复动作词', () => {
    const view = render(idle({ items: [monkeyItem()] as never }))
    const card = view.querySelector('li[data-actor="zodiac-monkey"] .zodiac-hall__card')
    expect(card?.textContent).toContain('新闻分析')
    expect(view.querySelector('.zodiac-hall__card-title')?.textContent).toBe('「参议院即将在停摆期限前数小时审议资金法案」')
    expect(view.querySelector('.zodiac-hall__card-note')?.textContent).toContain('中性 · 强度 3/5 · 政府资金延续')
    expect(card?.textContent).not.toContain('进行情报研判')
    expect(card?.textContent).not.toContain('原文已清理')
  })

  it('有对象没有摘要：只画两行，不画空的摘要行', () => {
    const view = render(idle({ items: [monkeyItem({ summary: undefined })] as never }))
    expect(view.querySelector('.zodiac-hall__card-title')?.textContent).toContain('参议院')
    expect(view.querySelector('.zodiac-hall__card-note')).toBeNull()
  })

  it('既没对象也没摘要：这一行不进列表（只剩「谁 · 动作 + 已完成」就是空汇报）', () => {
    const view = render(idle({ items: [monkeyItem({ titleParams: {}, summary: undefined })] as never }))
    expect(view.querySelector('li[data-actor="zodiac-monkey"]')).toBeNull()
  })

  it('同一个 workKey 两行（running + succeeded）：只留 seq 最大的一条', () => {
    const view = render(idle({
      items: [monkeyItem({ seq: 9, status: 'running' as const, summary: '中性 · 强度 3/5 · 正在写' }), monkeyItem({ seq: 10 })] as never
    }))
    const rows = view.querySelectorAll('li[data-actor="zodiac-monkey"]')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.textContent).toContain('政府资金延续')
  })
})

describe('殿上的用量：行尾轻数字 + 详情四行（用户 2026-12-12）', () => {
  const newsItem = (tokens?: WorkLogListItem['tokens']) => ({
    seq: 12, workKey: 'run:usage-1', revision: 1, actorKey: 'zodiac-monkey' as const, moduleId: 'news-sentiment',
    eventKind: 'ai-action' as const, status: 'succeeded' as const,
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.monkey.aiAction',
    titleParams: { object: '参议院即将在停摆期限前数小时审议资金法案' },
    summary: '中性 · 强度 3/5 · 政府资金延续至3月19日但未通过全面拨款法案',
    occurredAt: '2026-12-12T06:00:00.000Z', recordedAt: '2026-12-12T06:00:00.000Z',
    bodyState: 'ok' as const, detailRef: {}, ...(tokens === undefined ? {} : { tokens })
  }) as WorkLogListItem

  it('行尾：输入＋输出之和，按 k 保留一位小数', () => {
    const view = render(idle({ items: [newsItem({ input: 10000, output: 2345, calls: 4 })] }))
    expect(view.querySelector('.zodiac-hall__usage-line')?.textContent).toBe('12.3k tok')
  })

  it('行尾：没有用量就一个字符都不出现', () => {
    const view = render(idle({ items: [newsItem()] }))
    expect(view.querySelector('.zodiac-hall__usage-line')).toBeNull()
  })

  it('行尾：只有输入没有输出，不给半个和', () => {
    const view = render(idle({ items: [newsItem({ input: 10000 })] }))
    expect(view.querySelector('.zodiac-hall__usage-line')).toBeNull()
  })

  it('详情：输入 / 输出 / 调用 / 缓存命中四行', () => {
    const view = render(idle(), { detail: { workKey: 'run:usage-1', items: [newsItem({ input: 10000, output: 2345, calls: 4, cached: 8000 })], bodyState: 'ok' } as never })
    const usage = view.querySelector('.zodiac-hall__usage-detail')
    expect(usage?.textContent).toContain('输入')
    expect(usage?.textContent).toContain('10.0k tok')
    expect(usage?.textContent).toContain('输出')
    expect(usage?.textContent).toContain('2.3k tok')
    expect(usage?.textContent).toContain('调用')
    expect(usage?.textContent).toContain('4 次')
    expect(usage?.textContent).toContain('缓存命中')
  })

  it('详情：缓存命中缺席就不画那一行', () => {
    const view = render(idle(), { detail: { workKey: 'run:usage-1', items: [newsItem({ input: 900, output: 90, calls: 1 })], bodyState: 'ok' } as never })
    expect(view.querySelector('.zodiac-hall__usage-detail')?.textContent).not.toContain('缓存命中')
    expect(view.querySelector('.zodiac-hall__usage-detail')?.textContent).toContain('900 tok'
    )
  })

  it('详情：没有用量就不出这一块（不写 0、不写未知）', () => {
    const view = render(idle(), { detail: { workKey: 'run:usage-1', items: [newsItem()], bodyState: 'ok' } as never })
    expect(view.querySelector('.zodiac-hall__usage-detail')).toBeNull()
  })

  it('数字格式只此一处：999 不用 k，1000 起一位小数', () => {
    expect(formatTokenCount(999)).toBe('999')
    expect(formatTokenCount(1000)).toBe('1.0k')
    expect(formatTokenCount(12345)).toBe('12.3k')
    expect(tokenTotal({ input: 1, output: 2 })).toBe(3)
    expect(tokenTotal({ input: 1 })).toBeUndefined()
  })
})

describe('殿详情：分析正文与触发来源（用户 2026-12-12）', () => {
  const item = {
    seq: 9, workKey: 'trigger:mi-ledger-cap-1', revision: 1, actorKey: 'zodiac-goat' as const, moduleId: 'capital',
    eventKind: 'ai-action' as const, status: 'succeeded' as const,
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.goat.aiAction', titleParams: {},
    summary: '资金面·平静 · 1 日 -1.9 亿（-0.07%）、7 日 +10.3 亿（+0.37%）',
    occurredAt: '2026-12-12T00:07:00.000Z', recordedAt: '2026-12-12T00:07:00.000Z',
    bodyState: 'ok' as const, detailRef: {}
  } as WorkLogListItem
  const detailWith = (analysisBody?: WorkLogDetail['analysisBody'], body?: { text: string }) => ({
    workKey: 'trigger:mi-ledger-cap-1', items: [item], bodyState: 'ok',
    ...(analysisBody === undefined ? {} : { analysisBody }),
    ...(body === undefined ? {} : { body })
  }) as WorkLogDetail

  it('有正文：分析块出现，段落按给的顺序、空段跳过', () => {
    const view = render(idle(), {
      detail: detailWith({ paragraphs: ['稳定币总量 2,805.4 亿，24 小时只减少 1.9 亿，规模基本没动。', '   ', '7 日净流入 10.3 亿、30 日净流出 76.6 亿，长线仍是净流出。'] })
    })
    const block = view.querySelector('.zodiac-hall__analysis')
    expect(block).not.toBeNull()
    const paragraphs = [...block!.querySelectorAll('p')].map((node) => node.textContent)
    expect(paragraphs).toHaveLength(2)
    expect(paragraphs[0]).toContain('24 小时只减少 1.9 亿')
    expect(paragraphs[1]).toContain('长线仍是净流出')
  })

  it('没有正文：整块不画（不留空标题）', () => {
    const view = render(idle(), { detail: detailWith() })
    expect(view.querySelector('.zodiac-hall__analysis')).toBeNull()
  })

  it('与上面已画过的正文重复的段落不再画第二遍', () => {
    const shared = '稳定币总量 2,805.4 亿，24 小时只减少 1.9 亿，规模基本没动。'
    const view = render(idle(), {
      detail: detailWith({ paragraphs: [shared, '价格读数：BTC 24 小时 +0.78%。'] }, { text: shared })
    })
    const paragraphs = [...view.querySelectorAll('.zodiac-hall__analysis p')].map((node) => node.textContent)
    expect(paragraphs).toEqual(['价格读数：BTC 24 小时 +0.78%。'])
  })

  it('触发来源：有人话就一行；没有就整行不出（不印内部 id）', () => {
    const withTrigger = render(idle(), { detail: detailWith({ paragraphs: ['一段'], triggerReason: '稳定币日频数据到货' }) })
    const line = withTrigger.querySelector('.zodiac-hall__trigger')
    expect(line?.textContent).toContain('稳定币日频数据到货')
    expect(line?.textContent).not.toContain('signal.')
  })

  it('触发来源缺席：整行不出', () => {
    const view = render(idle(), { detail: detailWith({ paragraphs: ['一段'] }) })
    expect(view.querySelector('.zodiac-hall__trigger')).toBeNull()
  })
})

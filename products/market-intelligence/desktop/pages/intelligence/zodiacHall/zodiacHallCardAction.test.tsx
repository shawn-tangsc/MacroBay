import { DatabaseSync } from 'node:sqlite'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { describe, expect, it } from 'vitest'

import type { WorkLogFeedState } from '../../../features/zodiac-hall/workLogFeed'
import { resolveProductTextKey } from '../../../shared/i18n/productTextKey'
import { agentRoles } from '../../../../contracts/agentRoles'
import { createWorkLogStore } from '../../../../service/intelligence/store/workLogStore'
import type { WorkLogListItem } from '../../../../service/intelligence/store/workLogReader'
import { ZodiacHall } from './ZodiacHall'
import { activityLineOf, cardActionOf, cardHeadAndSubjectOf } from './zodiacHallCardLines'

/**
 * 卡头动作词读**行自己的标题键**（用户 2026-12-15 第三次报同一处）：
 *
 * 同一只丑牛名下有播报、发布解读、网上取证三件事。按生肖写死一个词时，
 * 三类行的卡头全是「日程播报」，用户原话：「这个就不是日程播报了呀，是发布解读了呀」。
 *
 * 走**真库行 → 读口 → 渲染**（node 环境 + 静态渲染，不启应用）：
 * 1. 三类行卡头动作词必须三者不同，且分别是「日历播报」「发布解读」「网上取证」；
 * 2. 拿掉 titleKey 优先（不传 titleKey）→ 三者全回落成「日程播报」→ 这条判据会红；
 * 3. 通用 `.aiAction` 行仍用生肖词表（巳蛇是「发稿」，不是标题里的「写帖」）。
 */
const TITLE = 'pages.intelligence.portal.dashboard.workLog.title.ox'
const at = '2026-12-15T00:20:00.000Z'

const t = (key: string, params: Record<string, string | number> = {}): string =>
  resolveProductTextKey('zh-CN', key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))

/** 三类真实形状的丑牛行：播报（W5）/ 发布解读（W8）/ 网上取证（W7）。 */
function oxRows(): readonly WorkLogListItem[] {
  const store = createWorkLogStore(new DatabaseSync(':memory:'))
  const rows = [
    {
      workKey: 'broadcast:2026-12-15T00:10:00.000Z:auto',
      eventKind: 'ai-action' as const,
      titleKey: `${TITLE}.calendarBroadcast`,
      titleParams: { object: '美国11月CPI · 2026-11 期' }
    },
    {
      workKey: 'interpretation:62190927-5f1e-4a3c-9d0d-7f4b1c2d3e4f',
      eventKind: 'ai-action' as const,
      titleKey: `${TITLE}.interpretation`,
      titleParams: { object: '核心 CPI 年率 · 2026-11 期' }
    },
    {
      workKey: 'web-backfill:2026-12-15T00:15:00.000Z',
      eventKind: 'web-backfill' as const,
      titleKey: `${TITLE}.webBackfill`,
      titleParams: { object: '续请失业金 · 补官网' }
    }
  ]
  for (const [index, row] of rows.entries()) {
    const occurredAt = new Date(Date.parse(at) + index * 60_000).toISOString()
    store.appendWorkLog({
      workKey: row.workKey,
      revision: 1,
      actorKey: 'zodiac-ox',
      eventKind: row.eventKind,
      status: 'succeeded',
      occurredAt,
      recordedAt: occurredAt,
      titleKey: row.titleKey,
      titleParams: row.titleParams,
      detailRef: { roomId: 'room-1' },
      payload: { summary: `第 ${String(index + 1)} 行摘要` }
    } as never)
  }
  // 读口：按 work_key 折叠后一页（与殿同一份投影）。
  return store.list({ limit: 10, reportableOnly: true }).items
}

function render(items: readonly WorkLogListItem[]): string {
  const feed: WorkLogFeedState = {
    items, cursor: 0, status: 'ready', unreadable: false, pendingNewRecords: 0, cursorReset: false,
    activity: null, hasMore: false, loadingOlder: false
  }
  return renderToStaticMarkup(createElement(ZodiacHall, {
    feed, actors: [], activity: null, duty: null, detail: null,
    timeOf: () => '08:20', resolveText: t,
    onRetry: () => undefined, onLoadNewer: () => undefined, onLoadEarlier: () => undefined,
    onOpen: () => undefined, onClose: () => undefined
  }))
}

/** 从渲染出的 HTML 里取卡头「干支 · 场所 · 动作」那几段（类名固定，不依赖 DOM 实现）。 */
function headsOf(html: string): readonly string[] {
  const heads: string[] = []
  for (const match of html.matchAll(/class="zodiac-hall__card-who">([^<]*)</gu)) heads.push(match[1] ?? '')
  return heads
}

describe('丑牛三类行：卡头动作词三者不同（用户 2026-12-15）', () => {
  it('真库行 → 读口 → 渲染：播报 / 发布解读 / 网上取证 各自成词', () => {
    const html = render(oxRows())
    const heads = headsOf(html)
    expect(heads, `渲染出的卡头：${heads.join(' | ')}`).toHaveLength(3)
    for (const head of heads) expect(head.startsWith('丑牛 · 事件监听台 · ')).toBe(true)
    const actions = heads.map((head) => head.split(' · ').at(-1) ?? '')
    expect(actions.sort()).toEqual(['发布解读', '日历播报', '网上取证'].sort())
    expect(new Set(actions).size, '三类行的动作词必须三者不同').toBe(3)
    expect(actions).not.toContain('日程播报')
  })

  it('反向：不传 titleKey（拿掉标题优先）三类行全是「日程播报」——这条判据会红', () => {
    const role = agentRoles.find((entry) => entry.agentId === 'zodiac-ox')
    const roleTitle = role?.title ?? '丑牛 · 事件监听台'
    const withoutTitleKey = oxRows().map((item) => cardHeadAndSubjectOf({
      actorKey: item.actorKey,
      roleTitle,
      titleParams: item.titleParams as Record<string, unknown>,
      resolve: t,
      unavailable: ['对象未提供', '摘要未提供']
    }).head)
    expect(withoutTitleKey).toHaveLength(3)
    for (const head of withoutTitleKey) expect(head.endsWith(' · 日程播报')).toBe(true)
    expect(new Set(withoutTitleKey).size, '拿掉标题优先后应退化成同一个词').toBe(1)
  })

  it('通用 .aiAction 行仍用生肖词表：巳蛇是「发稿」，不是标题里的「写帖」', () => {
    const head = cardHeadAndSubjectOf({
      actorKey: 'zodiac-snake',
      roleTitle: '巳蛇 · 新闻编辑部',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
      titleParams: { object: '关于〈某帖〉的帖子' },
      resolve: t,
      unavailable: []
    }).head
    expect(head).toBe('巳蛇 · 新闻编辑部 · 发稿')
  })

  it('标题只有「干支 · 场所 · 对象」时回落生肖词（场所不是动作）', () => {
    const action = cardActionOf({
      actorKey: 'zodiac-dragon',
      roleTitle: '辰龙 · 宏观研究所',
      // 辰龙的模板就是「干支 · 场所 · {object}」：去掉对象后只剩场所，场所不能当动作。
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.dragon.aiAction',
      titleParams: { object: '美债 10Y · 4.32%' },
      resolve: t
    })
    expect(action).toBe('宏观研判')
  })

  /**
   * 语言无关（界面设计 2026-12-15）：早先按「候选 > 12 个字符就回落」判，那只对中文成立——
   * 英文动作短语普遍更长（"publish interpretation" 22 个字符），en 下三类行会全部回落成同一个词。
   * 判据改成结构：候选里还有 ` · ` 才说明切出来的不止一个片段。
   */
  it('英文动作词超过 12 个字符也照原样用，不按长度回落', () => {
    const action = cardActionOf({
      actorKey: 'zodiac-ox',
      roleTitle: 'Ox · Event desk',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.ox.interpretation',
      titleParams: { object: 'CPI · 2026-11' },
      resolve: (key, vars) => {
        if (key.endsWith('.ox.interpretation')) return `Ox · Event desk · publish interpretation${vars?.object === undefined ? '' : ` · ${String(vars.object)}`}`
        return t(key, vars as Record<string, string> | undefined)
      }
    })
    expect(action).toBe('publish interpretation')
  })

  it('切出来还有 ` · ` 的片段不是动作词（结构判据，不按语言分词表）', () => {
    const action = cardActionOf({
      actorKey: 'zodiac-ox',
      roleTitle: '丑牛 · 事件监听台',
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.ox.interpretation',
      titleParams: { object: 'CPI · 2026-11' },
      resolve: (key, vars) => (key.endsWith('.ox.interpretation')
        ? '丑牛 · 事件监听台 · publish · interpretation'
        : t(key, vars as Record<string, string> | undefined))
    })
    expect(action).toBe('日程播报')
  })

  it('标题里只有日期/计数片段时回落生肖词（不把「2026-12-15 版」当动作）', () => {
    const action = cardActionOf({
      actorKey: 'zodiac-rabbit',
      roleTitle: '卯兔 · 日报社',
      // 用一个「专用键」形状喂它，证明拦的是片段本身，不是键的类型。
      titleKey: 'pages.intelligence.portal.dashboard.workLog.title.ox.webBackfill',
      titleParams: { object: '续请失业金 · 补官网' },
      resolve: (key, vars) => {
        if (key.endsWith('.ox.webBackfill')) return '卯兔 · 日报社 · 2026-12-15 版 · 要闻 3 / 事件 2'
        return t(key, vars as Record<string, string> | undefined)
      }
    })
    expect(action).toBe('日报编制')
  })
})

/**
 * 活动条的角色名（界面设计 2026-12-15 必修②）：取法必须与状态条一致——**只写干支名**。
 * 原来原样印整串 title（「子鼠 · 行情观察台」），同一页就出现两种名字；取不到时还回落 actorKey。
 */
describe('活动条：角色名与状态条同一取法', () => {
  const line = (roleTitle: string): string => activityLineOf({
    actorKey: 'zodiac-rat',
    roleTitle,
    step: 'analyzing',
    stalled: false,
    stalledText: '',
    resolve: (key) => t(key)
  })

  it('只写干支名，不写场所段', () => {
    expect(line('子鼠 · 行情观察台')).toBe('子鼠 · 分析中')
  })

  it('取不到角色名时用中性词，绝不印内部键', () => {
    const out = line('')
    expect(out).toBe(`${t('pages.intelligence.portal.dashboard.workLog.hall.actorUnknown')} · 分析中`)
    expect(out).not.toContain('zodiac-rat')
  })
})

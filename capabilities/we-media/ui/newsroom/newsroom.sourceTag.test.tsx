// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, describe, expect, it } from 'vitest'

import { ToastHost } from '@platform/ui/components/toast'

import type { CandidateBoardRow } from '../../contracts/candidate'
import type { NewsroomReadClient } from '../read/newsroomReadClient'
import { NewsroomScreen } from './NewsroomScreen'
import { NewsroomSurface } from './NewsroomSurface'
import { resolveNewsroomKeyText } from './newsroomTextRuntime'

let host: HTMLDivElement | null = null
let root: Root | null = null

function unmount(): void {
  if (root !== null) act(() => { root?.unmount() })
  root = null
  if (host !== null) {
    const node = host
    host = null
    node.remove()
  }
}

afterEach(() => {
  unmount()
})

function render(element: ReactElement): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(createElement(ToastHost, null, element)) })
  return host
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 10; index += 1) await Promise.resolve()
  })
}

const t = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveNewsroomKeyText('zh-CN', key, params)

function row(input: Readonly<{
  id: string
  pool: 'material' | 'view'
  providerId: string
  providerLabel: string
  sourceRef?: string
  sourceKind?: CandidateBoardRow['sourceKind']
  sourceLabel?: string
  text?: string
  score?: number
}>): CandidateBoardRow {
  return {
    id: input.id,
    pool: input.pool,
    contentKind: 'text',
    text: input.text ?? `候选 ${input.id}`,
    sourceKind: input.sourceKind ?? 'analysis',
    ...(input.sourceRef === undefined ? {} : { sourceRef: input.sourceRef }),
    sourceLabel: input.sourceLabel ?? input.providerLabel,
    sourceState: 'ok',
    providerKind: input.providerId === 'zodiac-monkey' ? 'agent' : 'module',
    providerId: input.providerId,
    providerLabel: input.providerLabel,
    enteredAt: 1_767_000_000_000,
    status: 'pooled',
    canWrite: 'writable',
    validityKind: 'none',
    imageState: 'none',
    writable: true,
    validityState: 'ok',
    createdAt: 1_767_000_000_000,
    updatedAt: 1_767_000_000_000,
    ...(input.score === undefined ? {} : { score: input.score })
  }
}

const materialRows: readonly CandidateBoardRow[] = [
  row({ id: 'mat-ox-broadcast', pool: 'material', providerId: 'zodiac-ox', providerLabel: '丑牛 · 事件监听台', sourceRef: 'calendar-broadcast:evt-1:2026-12-27T06:00:00.000Z', score: 70 }),
  row({ id: 'mat-monkey-x', pool: 'material', providerId: 'zodiac-monkey', providerLabel: '申猴', sourceRef: 'x-post:1', score: 65 }),
  row({ id: 'mat-monkey-hot', pool: 'material', providerId: 'zodiac-monkey', providerLabel: '申猴', sourceRef: 'square-hot-topic:slug', score: 60 }),
  row({ id: 'mat-monkey-news', pool: 'material', providerId: 'zodiac-monkey', providerLabel: '申猴', sourceKind: 'news', sourceRef: 'news-1', score: 62 }),
  row({ id: 'mat-dog-wrong-prefix', pool: 'material', providerId: 'zodiac-dog', providerLabel: '戌狗 · 合约赌坊', sourceRef: 'square-hot-topic:slug', score: 58 }),
  row({ id: 'mat-news', pool: 'material', providerId: 'module:news', providerLabel: '新闻模块', sourceKind: 'news', sourceRef: 'news-2', score: 59 }),
  row({ id: 'mat-monkey-analysis', pool: 'material', providerId: 'zodiac-monkey', providerLabel: '申猴', sourceKind: 'analysis', sourceRef: 'analysis-run:legacy', score: 57 })
]

const viewRows: readonly CandidateBoardRow[] = [
  row({ id: 'view-dragon', pool: 'view', providerId: 'zodiac-dragon', providerLabel: '辰龙 · 宏观研究所', sourceRef: 'analysis-run:run-dragon', score: 85 }),
  row({ id: 'view-dog', pool: 'view', providerId: 'zodiac-dog', providerLabel: '戌狗 · 合约赌坊', sourceRef: 'analysis-series:zodiac-dog:all:run-dog-a:run-dog-b', score: 85 }),
  row({ id: 'view-rooster', pool: 'view', providerId: 'zodiac-rooster', providerLabel: '酉鸡 · 跨资产策略师', sourceRef: 'analysis-run:run-rooster', score: 85 }),
  row({ id: 'view-ox', pool: 'view', providerId: 'zodiac-ox', providerLabel: '丑牛 · 事件监听台', sourceRef: 'calendar-interpretation:evt-1:cpi:zh-CN', score: 65 }),
  row({ id: 'view-dog-bad', pool: 'view', providerId: 'zodiac-dog', providerLabel: '戌狗 · 合约赌坊', sourceRef: 'x-post:9', score: 60 })
]

function clientOf(): NewsroomReadClient {
  return {
    listBoard: async () => ({ state: 'available', rows: [], counts: { drafting: 0, ready: 0, published: 0 } }),
    postDetail: async () => null,
    listRuntime: async () => ({ state: 'available', orders: [] }),
    candidateBoard: async (input) => {
      const items = input?.pool === 'view' ? viewRows : materialRows
      return {
        state: 'available',
        board: {
          pools: {
            material: {
              items: materialRows,
              counts: { writable: materialRows.length, total: materialRows.length }
            },
            view: {
              items: viewRows,
              counts: { writable: viewRows.length, total: viewRows.length }
            }
          },
          gateStrip: [],
          recentDecision: null
        }
      }
    }
  }
}

function channelTexts(el: HTMLElement, pool: 'matPool' | 'viewPool'): string[] {
  return [...el.querySelectorAll(`#${pool} .cand-channel`)].map((node) => node.textContent ?? '')
}

function topTexts(el: HTMLElement, pool: 'matPool' | 'viewPool'): string[][] {
  return [...el.querySelectorAll(`#${pool} .cand-top`)].map((top) =>
    [...top.children].map((child) => child.textContent ?? ''))
}

describe('#122/§9.59 候选两池来源 tag（四家内部分析/丑牛播报）', () => {
  it('整页：四家观点各挂短名且位于分数后、状态前；丑牛播报素材挂丑牛；申猴 X/热点/舆情与其它来源不变', async () => {
    const el = render(createElement(NewsroomScreen, {
      resolveText: t,
      client: clientOf(),
      formatTime: (iso: string) => `FMT(${iso})`
    }))
    await settle()
    expect(channelTexts(el, 'viewPool')).toEqual(['辰龙', '戌狗', '酉鸡', '丑牛'])
    expect(channelTexts(el, 'matPool')).toEqual(['丑牛', 'X', '热点', '舆情'])
    expect(topTexts(el, 'viewPool')[0]).toEqual(['观 01', '85 分', '辰龙', '待巳蛇选'])
    expect(topTexts(el, 'viewPool')[1]).toEqual(['观 02', '85 分', '戌狗', '待巳蛇选'])
    expect(topTexts(el, 'matPool')[0]).toEqual(['素 01', '70 分', '丑牛', '待选用'])
    // 四家但前缀不符 / 普通素材 / 申猴带 analysis 前缀的旧候选均不挂。
    expect(el.querySelectorAll('#matPool .cand-channel')).toHaveLength(4)
    expect(el.querySelectorAll('#viewPool .cand-channel')).toHaveLength(4)
    for (const node of el.querySelectorAll('.cand-channel')) expect(node.className).toBe('cand-channel')
  })

  it('殿抽屉：同一组件同一批来源 tag，两宿主一致', async () => {
    const el = render(createElement(NewsroomSurface, { onClose: () => undefined, client: clientOf() }))
    await settle()
    expect(channelTexts(el, 'viewPool')).toEqual(['辰龙', '戌狗', '酉鸡', '丑牛'])
    expect(channelTexts(el, 'matPool')).toEqual(['丑牛', 'X', '热点', '舆情'])
    expect(topTexts(el, 'matPool')[0]).toEqual(['素 01', '70 分', '丑牛', '待选用'])
  })

  it('文案键中英齐：辰龙/戌狗/酉鸡/丑牛 · Dragon/Dog/Rooster/Ox', () => {
    expect(resolveNewsroomKeyText('zh-CN', 'pages.weMedia.newsroom.pool.sourceTag.dragon')).toBe('辰龙')
    expect(resolveNewsroomKeyText('zh-CN', 'pages.weMedia.newsroom.pool.sourceTag.dog')).toBe('戌狗')
    expect(resolveNewsroomKeyText('zh-CN', 'pages.weMedia.newsroom.pool.sourceTag.rooster')).toBe('酉鸡')
    expect(resolveNewsroomKeyText('zh-CN', 'pages.weMedia.newsroom.pool.sourceTag.ox')).toBe('丑牛')
    expect(resolveNewsroomKeyText('en-US', 'pages.weMedia.newsroom.pool.sourceTag.dragon')).toBe('Dragon')
    expect(resolveNewsroomKeyText('en-US', 'pages.weMedia.newsroom.pool.sourceTag.dog')).toBe('Dog')
    expect(resolveNewsroomKeyText('en-US', 'pages.weMedia.newsroom.pool.sourceTag.rooster')).toBe('Rooster')
    expect(resolveNewsroomKeyText('en-US', 'pages.weMedia.newsroom.pool.sourceTag.ox')).toBe('Ox')
  })
})

// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, describe, expect, it } from 'vitest'

import type { WorkLogDetail } from '@platform/agent-hall'
import { workLogText } from '@platform/i18n/workLogText'

import { POST_RUN_TEXT } from '../postRunDetail/postRunDetailText'
import { PostGenerationDetailContent } from './PostGenerationDetailContent'
import { POST_GEN_DETAIL_COPY_KEYS } from './postGenerationDetailCopyKeys'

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

function flatten(node: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (typeof node === 'string') {
    out[prefix] = node
    return out
  }
  if (node === null || typeof node !== 'object') return out
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    flatten(value, prefix === '' ? key : `${prefix}.${key}`, out)
  }
  return out
}

const BASE = 'pages.intelligence.portal.dashboard.workLog.hall.postRun.'
const zhTable = flatten(workLogText['zh-CN'].hall.postRun)
const enTable = flatten(workLogText['en-US'].hall.postRun)

function resolverOf(table: Readonly<Record<string, string>>): (key: string, params?: Readonly<Record<string, string | number>>) => string {
  return (key, params) => {
    const tail = key.startsWith(BASE) ? key.slice(BASE.length) : key
    const raw = table[tail] ?? key
    if (params === undefined) return raw
    return raw.replace(/\{(\w+)\}/gu, (whole, name: string) => (params[name] === undefined ? whole : String(params[name])))
  }
}
const resolveZh = resolverOf(zhTable)
const resolveEn = resolverOf(enTable)

function item(payload: Readonly<Record<string, unknown>>): WorkLogDetail {
  return {
    workKey: 'postgen:三棒版@2026-12-27T07:00:00.000Z',
    bodyState: 'ok' as never,
    items: [{
      seq: 9,
      workKey: 'postgen:三棒版@2026-12-27T07:00:00.000Z',
      revision: 1,
      actorKey: 'zodiac-snake' as never,
      moduleId: 'news',
      eventKind: 'ai-action' as never,
      status: 'succeeded' as never,
      titleKey: '',
      titleParams: {},
      occurredAt: '2026-12-27T07:00:00.000Z',
      recordedAt: '2026-12-27T07:00:00.000Z',
      bodyState: 'ok' as never,
      detailRef: { groupName: '巳蛇 · 生成帖子 · 三棒版' },
      payload
    }]
  }
}

function render(payload: Readonly<Record<string, unknown>>, resolver = resolveZh): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const element: ReactElement = createElement(PostGenerationDetailContent, { detail: item(payload), resolveText: resolver })
  act(() => { root?.render(element) })
  return host
}

function headersOf(el: HTMLElement): string[] {
  return [...el.querySelectorAll('.ant-collapse-header')].map((node) => node.textContent ?? '')
}

function groupBodyOf(el: HTMLElement, prefix: string): HTMLElement | null {
  const header = [...el.querySelectorAll('.ant-collapse-header')].find((node) => (node.textContent ?? '').startsWith(prefix))
  return header?.closest('.ant-collapse-item')?.querySelector<HTMLElement>('.collapsible-group__body') ?? null
}

function kvOf(body: Element | null): { label: string; value: string }[] {
  return [...(body?.querySelectorAll('.post-run__kv') ?? [])].map((row) => ({
    label: row.querySelector('.post-run__k')?.textContent ?? '',
    value: row.querySelector('.post-run__v')?.textContent ?? ''
  }))
}

const BRIEF = Object.freeze({
  thesis: '拿着 stETH 的人不用动。',
  evidence: ['  依据一：官方读数  ', '', '依据二：截至 12-27'],
  reader: '同资产持有人，怕赎回亏',
  numbers: { allow: ['  估算约 3.27 亿美元  ', '9 个基点'], forbid: ['别拿验证者数量换算'] }
})

const THREE_STEPS = Object.freeze([
  { at: '2026-12-27T07:00:01.000Z', actor: '巳蛇 · 新闻编辑部', name: '初判', data: '初判：交 brief 与 sourcePack', ms: 1_500 },
  { at: '2026-12-27T07:00:02.000Z', actor: '墨鳞 · 观点评论', name: '正文', data: '【正文】某帖正文。', ms: 4_200 },
  { at: '2026-12-27T07:00:03.000Z', actor: '巳蛇 · 新闻编辑部', name: '终审', data: '结论：过', ms: 800 }
])

const RECEIPT = Object.freeze({
  爆点: '爆点值', 判断: '判断值', 依据: '依据值', 反证: '反证值', 失效条件: '失效条件值', 身份: '身份值'
})

describe('§9.60/schema 5 三棒生成详情', () => {
  it('schema 5：3 行时间线 + 初判 brief 五行，不渲染旧判断/素材/开工前/大纲四组', () => {
    const el = render({
      kind: 'post-generation', schema: 5,
      steps: THREE_STEPS,
      members: ['巳蛇 · 新闻编辑部', '墨鳞 · 观点评论'],
      brief: BRIEF,
      sourcePack: { items: [] },
      post: { title: '某帖标题', body: '某帖正文。' },
      reviews: { final: { verdict: '过', reason: '事实核对通过', rounds: '1' } },
      receipt: RECEIPT,
      plan: { form: 'opinion-comment', writer: '墨鳞' },
      materialSheet: { 事实句: '旧素材不应显示' },
      prep: { 问题: '旧开工不应显示' },
      outline: { 判断: '旧大纲不应显示' },
      ok: true, seconds: 12
    })
    const headers = headersOf(el)
    for (const label of ['过程', '初判 brief', '审稿', '回执', '发布']) {
      expect(headers.some((header) => header.startsWith(label)), `缺组：${label}`).toBe(true)
    }
    const order = ['过程', '初判 brief', '审稿', '回执', '发布']
      .map((label) => headers.findIndex((header) => header.startsWith(label)))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(headers.find((header) => header.startsWith('过程'))).toContain('3')
    expect(headers.find((header) => header.startsWith('初判 brief'))).toContain('4')
    for (const oldLabel of ['判断', '素材', '开工前', '大纲']) {
      expect(headers.some((header) => header.startsWith(oldLabel)), `schema 5 不应渲染旧组：${oldLabel}`).toBe(false)
    }
    const text = el.textContent ?? ''
    expect(text).not.toContain('旧素材不应显示')
    expect(text).not.toContain('旧开工不应显示')
    expect(text).not.toContain('旧大纲不应显示')

    const timelineRows = [...el.querySelectorAll('.post-run__tl-row')]
    expect(timelineRows).toHaveLength(3)
    expect(timelineRows.map((row) => row.textContent ?? '').join('|')).toContain('初判')
    expect(timelineRows.map((row) => row.textContent ?? '').join('|')).toContain('墨鳞')
    expect(timelineRows.map((row) => row.textContent ?? '').join('|')).toContain('终审')

    const briefRows = kvOf(groupBodyOf(el, '初判 brief'))
    expect(briefRows.map((row) => row.label)).toEqual([
      '观点一句', '依据', '读者（怕什么、想做什么）', '数字白名单', '数字禁区'
    ])
    expect(briefRows.map((row) => row.value)).toEqual([
      '拿着 stETH 的人不用动。',
      '依据一：官方读数\n依据二：截至 12-27',
      '同资产持有人，怕赎回亏',
      '估算约 3.27 亿美元\n9 个基点',
      '别拿验证者数量换算'
    ])
  })

  it('schema 5 缺态：brief 整体 null/缺 → 暂无记录；单字段空 → 该行缺态；numbers null → 两行缺态', () => {
    const el = render({
      kind: 'post-generation', schema: 5, steps: THREE_STEPS, post: { title: '标题', body: '正文' },
      brief: null, sourcePack: { items: [] }, receipt: RECEIPT, ok: true, seconds: 3
    })
    expect(groupBodyOf(el, '初判 brief')?.textContent ?? '').toContain('暂无记录')
    unmount()

    const partial = render({
      kind: 'post-generation', schema: 5, steps: THREE_STEPS, post: { title: '标题', body: '正文' },
      brief: { thesis: null, evidence: [], reader: '', numbers: { allow: null, forbid: ['禁区数'] } },
      sourcePack: { items: [] }, receipt: RECEIPT, ok: true, seconds: 3
    })
    const partialRows = kvOf(groupBodyOf(partial, '初判 brief'))
    expect(partialRows.map((row) => row.label)).toEqual([
      '观点一句', '依据', '读者（怕什么、想做什么）', '数字白名单', '数字禁区'
    ])
    expect(partialRows.slice(0, 4).map((row) => row.value)).toEqual(['这一单没记', '这一单没记', '这一单没记', '这一单没记'])
    expect(partialRows[4]!.value).toBe('禁区数')
    unmount()

    const noNumbers = render({
      kind: 'post-generation', schema: 5, steps: THREE_STEPS, post: { title: '标题', body: '正文' },
      brief: { thesis: '观点', evidence: ['依据'], reader: '读者', numbers: null },
      sourcePack: { items: [] }, receipt: RECEIPT, ok: true, seconds: 3
    })
    const numberRows = kvOf(groupBodyOf(noNumbers, '初判 brief'))
    expect(numberRows[3]!.value).toBe('这一单没记')
    expect(numberRows[4]!.value).toBe('这一单没记')
  })

  it('schema 5 仅有 brief、正文/步骤暂空：不被「数据未上报」顶掉', () => {
    const el = render({
      kind: 'post-generation', schema: 5, steps: [], brief: BRIEF, sourcePack: { items: [] },
      post: { title: null, body: null }, receipt: null, ok: false, seconds: 0
    })
    const text = el.textContent ?? ''
    expect(text).not.toContain('数据未上报')
    expect(groupBodyOf(el, '初判 brief')?.textContent ?? '').toContain('拿着 stETH 的人不用动。')
  })

  it('schema 4 旧 8 棒：仍渲染旧四组、无初判 brief；缺字段按「这单没记」、终审只一行不回旧三行', () => {
    const el = render({
      kind: 'post-generation', schema: 4,
      steps: THREE_STEPS,
      post: { title: '旧标题', body: '旧正文' },
      news: { title: '素材标题' },
      materialSheet: { 事实句: '事实句值', 原文引句: null, 读数明细: null, 传导: null, 失效条件: null },
      plan: { form: 'opinion-comment', writer: '墨鳞', defaulted: false },
      prep: {}, outline: {}, reviews: {},
      receipt: RECEIPT, ok: true, seconds: 6
    })
    const headers = headersOf(el)
    for (const label of ['过程', '判断', '素材', '开工前', '大纲', '审稿', '回执', '发布']) {
      expect(headers.some((header) => header.startsWith(label)), `缺旧组：${label}`).toBe(true)
    }
    expect(headers.some((header) => header.startsWith('初判 brief'))).toBe(false)
    const materialRows = kvOf(groupBodyOf(el, '素材'))
    expect(materialRows.find((row) => row.label === '原文引句')?.value).toBe('这一单没记')
    expect(el.textContent ?? '').not.toContain('库里没有这个字段')
    const reviewText = groupBodyOf(el, '审稿')?.textContent ?? ''
    expect(reviewText).toContain('暂无记录')
    expect(reviewText).not.toContain('审卡与大纲')
    expect(reviewText).not.toContain('审正文')
    expect(reviewText).not.toContain('审标题')
  })

  it('schema ≤3 旧 11/9 棒：无 brief 组，reviews.final 缺席仍走旧三行', () => {
    const el = render({
      kind: 'post-generation', schema: 3,
      steps: THREE_STEPS,
      post: { title: '旧标题', body: '旧正文' },
      reviews: {
        card: { verdict: '过', reason: '审卡理由', rounds: '0' },
        draft: { verdict: '发', reason: '审正文理由', rounds: '1' },
        title: { verdict: '过', reason: '审标题理由', rounds: '0' }
      },
      receipt: RECEIPT, ok: true, seconds: 6
    })
    expect(headersOf(el).some((header) => header.startsWith('初判 brief'))).toBe(false)
    const reviewRows = kvOf(groupBodyOf(el, '审稿'))
    expect(reviewRows.map((row) => row.label)).toEqual(['审卡与大纲', '审正文', '审标题'])
  })

  it('6 个新文案键中英齐，且自动进入抽屉批量解析键表', () => {
    expect(resolveZh(POST_RUN_TEXT.group.brief)).toBe('初判 brief')
    expect(resolveEn(POST_RUN_TEXT.group.brief)).toBe('Initial brief')
    expect(resolveZh(POST_RUN_TEXT.brief.thesis)).toBe('观点一句')
    expect(resolveEn(POST_RUN_TEXT.brief.thesis)).toBe('One-line view')
    expect(resolveZh(POST_RUN_TEXT.brief.evidence)).toBe('依据')
    expect(resolveEn(POST_RUN_TEXT.brief.evidence)).toBe('Evidence')
    expect(resolveZh(POST_RUN_TEXT.brief.reader)).toBe('读者（怕什么、想做什么）')
    expect(resolveEn(POST_RUN_TEXT.brief.reader)).toBe('Reader (fears and goals)')
    expect(resolveZh(POST_RUN_TEXT.brief.allow)).toBe('数字白名单')
    expect(resolveEn(POST_RUN_TEXT.brief.allow)).toBe('Allowed numbers')
    expect(resolveZh(POST_RUN_TEXT.brief.forbid)).toBe('数字禁区')
    expect(resolveEn(POST_RUN_TEXT.brief.forbid)).toBe('Numbers not to use')
    expect(POST_GEN_DETAIL_COPY_KEYS).toEqual(expect.arrayContaining([
      POST_RUN_TEXT.group.brief,
      POST_RUN_TEXT.brief.thesis,
      POST_RUN_TEXT.brief.evidence,
      POST_RUN_TEXT.brief.reader,
      POST_RUN_TEXT.brief.allow,
      POST_RUN_TEXT.brief.forbid
    ]))
  })
})

// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, describe, expect, it } from 'vitest'

import type { CandidateDetail } from '../../contracts/candidate'
import { CandidateDetailRealBody } from './CandidateDetailRealBody'
import { makeNewsroomTime } from './newsroomTime'
import { resolveNewsroomKeyText } from './newsroomTextRuntime'
import type { CandidateDetailState } from './newsroomModel'

let host: HTMLDivElement | null = null
let root: Root | null = null
afterEach(() => {
  if (root !== null) act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
})

const t = (key: string, params?: Readonly<Record<string, string | number>>): string => resolveNewsroomKeyText('zh-CN', key, params)
const time = makeNewsroomTime('UTC', 'zh-CN', (iso) => `FMT(${iso})`)

function candidate(overrides: Partial<CandidateDetail>): CandidateDetail {
  return {
    id: 'cand-954', pool: 'view', contentKind: 'link', text: '正文', title: '@EmberCN 的博主帖（观点）',
    url: 'https://x.com/EmberCN/status/2136990781051449851',
    sourceKind: 'external', sourceLabel: 'EmberCN · 链上数据分析博主', sourceState: 'ok',
    providerKind: 'agent', providerId: 'zodiac-monkey', providerLabel: '申猴',
    imageState: 'none', enteredAt: 1_767_000_000_000, status: 'pooled', canWrite: 'writable',
    validityKind: 'none', validityState: 'ok', writable: true, createdAt: 1_767_000_000_000, updatedAt: 1_767_000_000_000,
    decisions: [], recentDecision: null, scoreFresh: false,
    ...overrides
  } as CandidateDetail
}

function renderDetail(c: CandidateDetail): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const state: CandidateDetailState = { state: 'real', candidate: c }
  act(() => {
    root?.render(createElement(CandidateDetailRealBody, {
      state, pool: 'view', index: 0, total: 1, resolveText: t, time, onRetry: () => undefined
    }))
  })
  return host
}

describe('§9.54 候选详情链接可点（两池/两宿主共用组件）', () => {
  it('原始链接块 http(s) 渲染为 <a target=_blank rel=noreferrer>；正文 URL 成链且文字逐字不变', () => {
    const text = '第一条\n链接 https://arkm.com/explorer/address/0xa。\n再看 https://arkm.com/explorer/address/0xb. 结尾'
    const el = renderDetail(candidate({ text }))
    const raw = el.querySelector('.cd-link-ph a')!
    expect(raw).not.toBeNull()
    expect(raw.getAttribute('href')).toBe('https://x.com/EmberCN/status/2136990781051449851')
    expect(raw.getAttribute('target')).toBe('_blank')
    expect(raw.getAttribute('rel')).toBe('noreferrer')
    expect(raw.textContent).toBe('https://x.com/EmberCN/status/2136990781051449851')
    const body = el.querySelector('.cd-text')!
    const anchors = [...body.querySelectorAll('a')]
    expect(anchors.map((a) => a.getAttribute('href'))).toEqual([
      'https://arkm.com/explorer/address/0xa',
      'https://arkm.com/explorer/address/0xb'
    ])
    expect(anchors.map((a) => a.textContent)).toEqual([
      'https://arkm.com/explorer/address/0xa',
      'https://arkm.com/explorer/address/0xb'
    ])
    for (const a of anchors) {
      expect(a.getAttribute('target')).toBe('_blank')
      expect(a.getAttribute('rel')).toBe('noreferrer')
      expect(a.tagName).toBe('A')
    }
    expect(body.textContent).toBe(text)
  })

  it('原始链接非 http(s) 保持纯文本；正文无 URL 时无锚点；裸域名/危险协议不可点', () => {
    const el = renderDetail(candidate({
      url: 'javascript:alert(1)', text: '裸域名 arkm.com/explorer/address/0xa 和 javascript:alert(1) 与 mailto:a@b.com'
    }))
    expect(el.querySelector('.cd-link-ph a')).toBeNull()
    expect(el.querySelector('.cd-link-ph > div > span')?.textContent).toBe('javascript:alert(1)')
    expect(el.querySelector('.cd-text')?.querySelectorAll('a')).toHaveLength(0)
    expect(el.querySelector('.cd-text')?.textContent).toBe('裸域名 arkm.com/explorer/address/0xa 和 javascript:alert(1) 与 mailto:a@b.com')
  })

  it('来源一格显示 sourceLabel 原串（X 名字·备注由数据提供），提供方不动', () => {
    const el = renderDetail(candidate({}))
    const sourceCell = [...el.querySelectorAll('.cd-side .cd-kv')].find((row) => row.querySelector('.k')?.textContent === '来源')
    expect(sourceCell?.querySelector('.v')?.textContent).toBe('EmberCN · 链上数据分析博主')
    const providerCell = [...el.querySelectorAll('.cd-side .cd-kv')].find((row) => row.querySelector('.k')?.textContent === '提供方')
    expect(providerCell?.querySelector('.v')?.textContent).toBe('申猴')
  })

  it('正文锚点可聚焦（Tab 可达）', () => {
    const el = renderDetail(candidate({ text: '看 https://example.com/x 这一段' }))
    const anchor = el.querySelector<HTMLAnchorElement>('.cd-text a')!
    expect(anchor.tabIndex).toBe(0)
    anchor.focus()
    expect(document.activeElement).toBe(anchor)
  })
})

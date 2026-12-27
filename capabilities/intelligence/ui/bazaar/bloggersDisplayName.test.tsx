// @vitest-environment happy-dom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { BloggerPostView } from '../../contracts/bloggerPosts'
import { BloggersPanel } from './BloggersPanel'
import { BloggerDetail } from './BloggerDetail'
import { StagePanel } from './StagePanel'
import type { BazaarDeckItem } from './bazaarModel'
import { resolveBazaarKeyText } from './bazaarTextRuntime'
import { makeBazaarTime } from './bazaarTime'

const resolveZh = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveBazaarKeyText('zh-CN', key, params)
const timeUtc = makeBazaarTime('UTC', 'zh-CN')

const postWithName: BloggerPostView = {
  id: 'p1', handle: 'EmberCN', displayName: '余烬',
  postedAt: '2026-12-26T05:00:00.000Z', url: 'https://x.com/EmberCN/status/p1',
  text: '观点帖正文', textState: 'available'
}
const postWithoutName: BloggerPostView = {
  id: 'p2', handle: 'thankUcrypto',
  postedAt: '2026-12-26T05:05:00.000Z', url: 'https://x.com/thankUcrypto/status/p2',
  text: '没有显示名的帖子', textState: 'available'
}

function panelHtml(items: readonly BloggerPostView[]): string {
  return renderToStaticMarkup(createElement(BloggersPanel, {
    feed: { state: 'available', items, reason: null },
    collectionMeta: { state: 'hidden' },
    failureReason: null,
    failureNeedsRestart: false,
    onRetry: () => undefined,
    resolveText: resolveZh,
    time: timeUtc,
    selectedId: null,
    onSelect: () => undefined
  }))
}

describe('博主帖显示名（卡片/详情/舞台统一，不并列账号）', () => {
  it('卡片有 displayName 显示名字、不再显示 @handle；缺失回退 @handle；aria-label 用同一展示名', () => {
    const html = panelHtml([postWithName, postWithoutName])
    expect(html).toContain('余烬')
    expect(html).toContain('@thankUcrypto')
    expect(html).not.toContain('@EmberCN')
    expect(html).toContain('aria-label="查看这条博主帖：余烬"')
    expect(html).toContain('aria-label="查看这条博主帖：@thankUcrypto"')
    expect(html).not.toContain('aria-label="查看这条博主帖：@EmberCN"')
  })

  it('详情 h3 用 displayName；缺失回退 @handle', () => {
    const withName = renderToStaticMarkup(createElement(BloggerDetail, {
      post: postWithName, resolveText: resolveZh, time: timeUtc
    }))
    expect(withName).toContain('<h3>余烬</h3>')
    expect(withName).not.toContain('@EmberCN')
    const fallback = renderToStaticMarkup(createElement(BloggerDetail, {
      post: postWithoutName, resolveText: resolveZh, time: timeUtc
    }))
    expect(fallback).toContain('<h3>@thankUcrypto</h3>')
  })

  it('舞台选中博主帖的 subject 与 slip 头部使用同一展示名；缺失回退 @handle', () => {
    const renderStage = (post: BloggerPostView): string => {
      const deckItems: readonly BazaarDeckItem[] = [{ kind: 'blogger', item: post }]
      return renderToStaticMarkup(createElement(StagePanel, {
        reducedMotion: true,
        active: true,
        deckItems,
        deckIndex: 0,
        leaving: undefined,
        transition: 0,
        hotCapturedAt: '2026-12-26T05:00:00.000Z',
        squad: { state: 'available', members: [], asOf: null, reason: null },
        squadFailureReason: '',
        onRetrySquad: () => undefined,
        resolveText: resolveZh,
        time: timeUtc
      }))
    }
    const withName = renderStage(postWithName)
    expect(withName).toContain('余烬')
    expect(withName).not.toContain('@EmberCN')
    const fallback = renderStage(postWithoutName)
    expect(fallback).toContain('@thankUcrypto')
  })
})

// @vitest-environment happy-dom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { BloggerPostView } from '../../contracts/bloggerPosts'
import { BloggersPanel } from './BloggersPanel'
import { resolveBazaarKeyText } from './bazaarTextRuntime'
import { makeBazaarTime } from './bazaarTime'

const resolveZh = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveBazaarKeyText('zh-CN', key, params)
const timeUtc = makeBazaarTime('UTC', 'zh-CN')

const postWithDescription: BloggerPostView = {
  id: 'p1', handle: 'cz_binance', displayName: 'CZ', description: '币安创始人',
  postedAt: '2026-12-26T05:00:00.000Z', url: 'https://x.com/cz_binance/status/p1',
  text: '观点帖正文', textState: 'available'
}
const postWithoutDescription: BloggerPostView = {
  id: 'p2', handle: 'sama', displayName: 'Sam Altman',
  postedAt: '2026-12-26T05:05:00.000Z', url: 'https://x.com/sama/status/p2',
  text: '没有备注的帖子', textState: 'available'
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

describe('博主帖卡片身份备注（来自白名单 description）', () => {
  it('卡片头在博主名字旁显示备注；无备注时不渲染备注元素', () => {
    const html = panelHtml([postWithDescription, postWithoutDescription])
    expect(html).toContain('CZ')
    expect(html).toContain('币安创始人')
    expect(html).toContain('Sam Altman')
    const described = html.match(/<div class="blogger-head">[\s\S]*?<\/div>/u)
    expect(described?.[0]).toContain('CZ')
    expect(described?.[0]).toContain('币安创始人')
    const count = (html.match(/class="blogger-description"/gu) ?? []).length
    expect(count).toBe(1)
  })

  it('空白 description 视为无备注，不占位', () => {
    const html = panelHtml([{ ...postWithoutDescription, description: '   ' }])
    expect(html).not.toContain('blogger-description')
  })
})

import { describe, expect, it } from 'vitest'

import { webSearchToolNames } from '@platform/ai/web-search/tools/webSearchToolNames'

import { analysisAllowedToolsFor, newsAllowedToolsOfZodiacKey, newsSentimentAllowedToolsOfRole } from './analysisAllowedTools'

/**
 * 申猴这档放行**内置** `web_fetch`（用户 2026-12-09：「webfetch 这个不是基础工具吗？」）。
 *
 * 原先申猴只拿到产品只读工具、没有任何联网能力，于是「只来了一条标题没有正文」时它读不到原文。
 * 现在给它内置的网页读取能力（走平台代理感知的 fetch），**不另造第二个出入口**——自建的
 * `fetch_news_article` 已撤回。
 */
describe('申猴的联网许可', () => {
  it('includes the built-in web_fetch and still excludes every write tool', () => {
    const tools = newsSentimentAllowedToolsOfRole()
    expect(tools).toContain('web_fetch')
    // 名字必须来自平台那份常量，不在我们这边另写一个字符串。
    expect(webSearchToolNames).toContain('web_fetch')
    // 只读纪律：名单里不许出现写动词。
    for (const tool of tools) {
      expect(tool).not.toMatch(/(?:^|_)(?:set|update|upsert|delete|remove|create|add|save|submit|approve|cancel|configure|toggle)(?:_|$)/u)
    }
  })

  it('hands it web_search as the last resort of the three-step fallback', () => {
    // 用户 2026-12-09：正文拿不到时要能搜；搜到的内容只用于「发生了什么」并标明来源。
    expect(newsSentimentAllowedToolsOfRole()).toContain('web_search')
    expect(newsSentimentAllowedToolsOfRole()).not.toContain('delete_news_item')
  })

  it('leaves the macro tier unchanged, and every other tier untouched', () => {
    expect(analysisAllowedToolsFor('macro-calendar')).toEqual(expect.arrayContaining(['web_fetch', 'web_search']))
    expect(analysisAllowedToolsFor('news-sentiment')).toEqual(expect.arrayContaining(['web_fetch', 'web_search']))
    // 别的档不给联网：返回 undefined 表示「沿用 bot 自己那套」。
    expect(analysisAllowedToolsFor('scheduledOpen')).toBeUndefined()
    expect(analysisAllowedToolsFor('open-interest')).toBeUndefined()
  })

  it('gives the four news-analysis authors the same read-only tool set including web_fetch/web_search', () => {
    for (const zodiacKey of ['deputy-monkey-news-a', 'deputy-monkey-news-b', 'deputy-monkey-fetch', 'deputy-monkey-digest']) {
      const allowed = analysisAllowedToolsFor(zodiacKey)
      // 每个小弟按自己角色声明的只读工具 + 内置联网两件（不拿申猴名单覆盖成同一套）
      expect(allowed, zodiacKey).toEqual(newsAllowedToolsOfZodiacKey(zodiacKey))
      expect(allowed, zodiacKey).toEqual(expect.arrayContaining(['web_fetch', 'web_search']))
      for (const tool of allowed ?? []) {
        expect(tool, zodiacKey).not.toMatch(/(?:^|_)(?:set|update|upsert|delete|remove|create|add|save|submit|approve|cancel|configure|toggle)(?:_|$)/u)
      }
    }
  })
})

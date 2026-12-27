import { describe, expect, it } from 'vitest'

import { intelligenceCapabilityManifest } from '../capability.manifest'
import { NEWS_SENTIMENT_BODY_SOURCE_IDS, NEWS_SENTIMENT_SOURCE_IDS } from '../schema/newsSentiment'
import { newsSentimentSourceModule } from './newsSourcesModel'
import { newsSentimentSourceNames } from './newsSentimentSettingsText'

describe('news sources convergence (schema 唯一真源)', () => {
  it('adds x-articles (Phase 1) to admission and body lists, and leaves Phase 2 sources out', () => {
    const ids = [...NEWS_SENTIMENT_SOURCE_IDS]
    expect(ids).toContain('x-articles')
    expect(ids).not.toContain('x-accounts')
    expect(ids).not.toContain('x-bloggers')
    expect([...NEWS_SENTIMENT_BODY_SOURCE_IDS]).toContain('x-articles')
    expect(NEWS_SENTIMENT_SOURCE_IDS).toHaveLength(8)
  })

  it('derives the settings grid cells and manifest settings sources from the same list', () => {
    expect(newsSentimentSourceModule.sourceIds).toEqual(NEWS_SENTIMENT_SOURCE_IDS)
    expect(newsSentimentSourceModule.cells.map((cell) => cell.sourceId)).toEqual(NEWS_SENTIMENT_SOURCE_IDS)
    expect(newsSentimentSourceModule.cells.map((cell) => cell.cellKey)).toEqual(NEWS_SENTIMENT_SOURCE_IDS)
    // 旧屏四个源仍使用逐字一致的格键（读者已存的格级开关主键）。
    for (const oldKey of ['sec-rss', 'coindesk-rss', 'binance-announcements', 'okx-latest-announcements']) {
      const cell = newsSentimentSourceModule.cells.find((candidate) => candidate.sourceId === oldKey)
      expect(cell?.cellKey).toBe(oldKey)
    }
    const settings = intelligenceCapabilityManifest.settings.find((entry) => entry.id === 'news-sources')
    expect(settings?.sources).toEqual(NEWS_SENTIMENT_SOURCE_IDS)
  })

  it('registers x-articles once (live with 10-account whitelist) with reader-safe names and approved copy', () => {
    const sources = intelligenceCapabilityManifest.sources.filter((entry) => entry.sourceId === 'x-articles')
    expect(sources).toHaveLength(1)
    const entry = sources[0]!
    expect(entry.providerId).toBe('x')
    expect(entry.catalog?.readiness).toBe('live')
    expect(entry.catalog?.readinessNote).toContain('白名单')
    expect(entry.catalog?.trustLevel).toBe('medium')
    expect(entry.catalog?.displayName).toBe('X')
    expect(entry.catalog?.displayNameZh).toBe('X')
    expect(entry.provider.displayName).toBe('X')
    expect(entry.provider.displayNameZh).toBe('X')
    expect(entry.provider.requiresProxy).toBe(false)
    expect(entry.provider.purposes).toEqual(['sentiment'])
    expect(entry.catalog?.parserStrategy).toBe('x-articles-v1')
    expect(entry.catalog?.adapterType).toBe('rest-api-poller')
    expect(entry.catalog?.supportsSentiment).toBe(true)
    expect(entry.catalog?.adapterConfig.apiBaseUrl).toBe('https://api.fxtwitter.com/2')
    expect(entry.provider.readiness).toBe('live')
    expect(entry.catalog?.adapterConfig.maxAgeDays).toBe(14)
    const accounts = entry.catalog?.adapterConfig.accounts as ReadonlyArray<{ restId: string; handle: string }>
    expect(accounts).toHaveLength(10)
    expect(accounts.map((account) => account.handle)).toEqual([
      'binance', 'coinbase', 'okx', 'SECGov', 'ethereum', 'solana', 'chainlink', 'arbitrum', 'OpenZeppelin', 'CertiK'
    ])
    expect(accounts.map((account) => account.restId)).toEqual([
      '877807935493033984', '574032254', '867617849208037377', '18481050', '2312333412',
      '951329744804392960', '1530530365', '1332033418088099843', '765981595383857152', '993673575230996480'
    ])
    expect(intelligenceCapabilityManifest.sources.some((candidate) => candidate.sourceId === 'x-accounts')).toBe(false)
    const bloggers = intelligenceCapabilityManifest.sources.find((candidate) => candidate.sourceId === 'x-bloggers')
    expect(bloggers?.providerId).toBe('x')
    expect(bloggers?.catalog?.supportsSentiment).toBe(false)
    expect(bloggers?.provider.purposes).toEqual([])
    expect(bloggers?.catalog?.readiness).toBe('live')
    expect(bloggers?.provider.readiness).toBe('live')
    const bloggerAccounts = bloggers?.catalog?.adapterConfig.accounts as ReadonlyArray<{ restId: string; handle: string }>
    expect(bloggerAccounts).toHaveLength(8)
    expect(bloggerAccounts.map((account) => account.handle)).toEqual([
      'ki_young_ju', 'EmberCN', 'nic_carter', 'LynAldenContact', 'CryptoHayes', 'VitalikButerin', 'hasufl', 'thankUcrypto'
    ])
    expect(bloggerAccounts.map((account) => account.restId)).toEqual([
      '302505363', '1499656309565657089', '420308365', '823766058909761536',
      '983993370048630785', '295218901', '566534886', '705564530936418304'
    ])
    expect(bloggerAccounts.find((account) => account.handle === 'thankUcrypto')).toMatchObject({
      restId: '705564530936418304', handle: 'thankUcrypto', label: '熬鹰资本', tier: 'kol'
    })
    expect(bloggers?.catalog?.readinessNote).toContain('只收白名单博主的带图/视频观点帖')
    expect(bloggers?.catalog?.readinessNote).not.toContain('8 个')
    expect(bloggers?.catalog?.readinessNote).toContain('只覆盖带图/视频且有文字的原帖')
    expect(bloggers?.catalog?.adapterConfig.maxAgeDays).toBe(7)
    expect(NEWS_SENTIMENT_SOURCE_IDS).not.toContain('x-bloggers')
  })

  it('has zh/en setting names for every news source, with the approved X copy', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      for (const sourceId of NEWS_SENTIMENT_SOURCE_IDS) {
        expect(newsSentimentSourceNames[language][sourceId], `${language}:${sourceId}`).toBeTruthy()
      }
    }
    expect(newsSentimentSourceNames['zh-CN']['x-articles']).toBe('X 长文')
    expect(newsSentimentSourceNames['en-US']['x-articles']).toBe('X Articles')
  })
})

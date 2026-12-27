import { describe, expect, it } from 'vitest'

import { createDefaultSourceProfile, resolveAndValidateRuntimeConfig } from '@capabilities/data-sources'
import { sourceCatalogEntries } from '@capabilities/generated/sourceRegistry'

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
    expect(NEWS_SENTIMENT_SOURCE_IDS).toHaveLength(9)
    expect(ids).toContain('blockbeats-newsflash')
    expect([...NEWS_SENTIMENT_BODY_SOURCE_IDS]).toContain('blockbeats-newsflash')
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
    const bloggerAccounts = bloggers?.catalog?.adapterConfig.accounts as ReadonlyArray<{ restId: string; handle: string; label?: string; description?: string; tier?: string }>
    expect(bloggerAccounts).toHaveLength(28)
    expect(bloggerAccounts.map((account) => account.handle)).toEqual(['ki_young_ju', 'EmberCN', 'nic_carter', 'LynAldenContact', 'CryptoHayes', 'VitalikButerin', 'hasufl', 'thankUcrypto', 'elonmusk', 'realDonaldTrump', 'SecScottBessent', 'CathieDWood', 'RayDalio', 'cz_binance', 'saylor', 'justinsuntron', 'brian_armstrong', 'heyibinance', 'fundstrat', 'SECPaulSAtkins', 'DonaldJTrumpJr', 'sundarpichai', 'satyanadella', 'sama', 'JDVance', 'BillAckman', 'JensenHuang', 'howardlutnick'])
    expect(bloggerAccounts.map((account) => account.restId)).toEqual(['302505363', '1499656309565657089', '420308365', '823766058909761536', '983993370048630785', '295218901', '566534886', '705564530936418304', '44196397', '25073877', '1889019333960998912', '2361631088', '62603893', '902926941413453824', '244647486', '902839045356744704', '14379660', '1003840309166366721', '2648357839', '1917675528082911232', '39344374', '14130366', '20571756', '1605', '1542228578', '880412538625810432', '2070631956824698880', '1393335583834091521'])
    expect(bloggerAccounts.find((account) => account.handle === 'thankUcrypto')).toMatchObject({
      restId: '705564530936418304', handle: 'thankUcrypto', label: '熬鹰资本', description: '加密交易员、X 博主', tier: 'kol'
    })
    expect(bloggerAccounts.find((account) => account.handle === 'elonmusk')).toMatchObject({
      restId: '44196397', handle: 'elonmusk', label: 'Elon Musk', description: '特斯拉和 SpaceX 掌舵人；一条帖可同时牵动美股与加密资产', tier: 'kol'
    })
    expect((bloggers?.catalog?.adapterConfig as Record<string, unknown>).maxAccountsPerPoll).toBe(20)
    expect((bloggers?.catalog?.adapterConfig as Record<string, unknown>).maxRequestsPerRound).toBe(20)
    expect((bloggers?.catalog?.adapterConfig as Record<string, unknown>).maxPostsPerPoll).toBe(30)
    expect(bloggers?.catalog?.readinessNote).toContain('只收白名单博主的带图/视频观点帖')
    expect(bloggers?.catalog?.readinessNote).not.toContain('8 个')
    expect(bloggers?.catalog?.readinessNote).toContain('只覆盖带图/视频且有文字的原帖')
    expect(bloggers?.catalog?.adapterConfig.maxAgeDays).toBe(7)
    expect(NEWS_SENTIMENT_SOURCE_IDS).not.toContain('x-bloggers')
  })

  it('has zh/en setting names for every news source, with the approved X and BlockBeats copy', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      for (const sourceId of NEWS_SENTIMENT_SOURCE_IDS) {
        expect(newsSentimentSourceNames[language][sourceId], `${language}:${sourceId}`).toBeTruthy()
      }
    }
    expect(newsSentimentSourceNames['zh-CN']['x-articles']).toBe('X 长文')
    expect(newsSentimentSourceNames['en-US']['x-articles']).toBe('X Articles')
    expect(newsSentimentSourceNames['zh-CN']['blockbeats-newsflash']).toBe('BlockBeats 律动')
    expect(newsSentimentSourceNames['en-US']['blockbeats-newsflash']).toBe('BlockBeats')
  })

  it('registers blockbeats-newsflash once: keyed, default enabled, live, rest-polled, 6h/50-item/1-page config', () => {
    const sources = intelligenceCapabilityManifest.sources.filter((entry) => entry.sourceId === 'blockbeats-newsflash')
    expect(sources).toHaveLength(1)
    const entry = sources[0]!
    expect(entry.providerId).toBe('blockbeats')
    expect(entry.catalog).toMatchObject({
      authMode: 'api-key', readiness: 'live', defaultEnabled: true, supportsRunNow: true,
      supportsSentiment: true, adapterType: 'rest-api-poller', parserStrategy: 'blockbeats-newsflash-v1',
      displayName: 'BlockBeats', displayNameZh: 'BlockBeats 律动', language: 'zh'
    })
    expect(entry.catalog?.adapterConfig).toMatchObject({
      endpointUrl: 'https://api-pro.theblockbeats.info/v1/newsflash',
      pageSize: 50, maxPages: 1, maxAgeDays: 0.25, maxResponseChars: 1_000_000, language: 'cn'
    })
    expect(entry.provider).toMatchObject({ displayName: 'BlockBeats', requiresProxy: true, purposes: ['sentiment'] })
    expect(String(entry.catalog?.readinessNote)).toContain('只收最近 6 小时')
    expect(String(entry.catalog?.readinessNote)).not.toMatch(/8 个|最新 \d+ 条/)
  })

  it('BlockBeats 默认开启但缺 key 时 missing-credential 不采；保存有效 key 后校验通过可采', () => {
    const definition = sourceCatalogEntries.find((entry) => entry.sourceId === 'blockbeats-newsflash') as never
    const sourceItems = { get: () => undefined, all: () => [] } as never
    const noKey = resolveAndValidateRuntimeConfig({ definition, hasCredential: false }, sourceItems)
    expect(noKey.config.enabled).toBe(true)
    expect(noKey.issues.map((issue) => issue.code)).toContain('missing-credential')
    const profile = { ...createDefaultSourceProfile(definition, sourceItems as never), credentialRef: 'blockbeats-newsflash-credentials' }
    const withKey = resolveAndValidateRuntimeConfig({ definition, profile, hasCredential: true }, sourceItems)
    expect(withKey.config.enabled).toBe(true)
    expect(withKey.issues).toEqual([])
  })
})

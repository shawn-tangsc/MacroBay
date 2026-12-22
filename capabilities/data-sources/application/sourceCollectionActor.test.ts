import { describe, expect, it } from 'vitest'

import { configureSourceRegistry } from './sourceRegistry'
import {
  NO_SOURCE_COLLECTION_STREAM_LINE_DEPS,
  createSourceCollectionStreamLineDeps,
  sourceCollectionActorOf,
  sourceCollectionNameOf
} from './sourceCollectionActor'

configureSourceRegistry({
  sourceCatalogEntries: [
    { sourceId: 'coindesk-rss', sourceGroup: 'mainstream-news', displayName: 'CoinDesk RSS' },
    { sourceId: 'alternative-fear-greed', sourceGroup: 'official-source', displayName: 'Fear & Greed', displayNameZh: '恐惧与贪婪' }
  ] as never,
  providerSourceItems: {}
})

describe('源 → 该能力主代理人（只用于流水里取角色名）', () => {
  it('按源归属到主代理人，未知源不硬配', () => {
    expect(sourceCollectionActorOf('coindesk-rss')).toBe('zodiac-monkey')
    expect(sourceCollectionActorOf('alternative-fear-greed')).toBe('zodiac-tiger')
    expect(sourceCollectionActorOf('macro-calendar-narwhal-holidays')).toBe('zodiac-ox')
    expect(sourceCollectionActorOf('macro-calendar-fed')).toBe('zodiac-ox')
    expect(sourceCollectionActorOf('not-a-source')).toBeUndefined()
  })

  it('源名按语言取：中文优先 displayNameZh，未知源回落 sourceId 而不是空串', () => {
    expect(sourceCollectionNameOf('alternative-fear-greed', 'zh-CN')).toBe('恐惧与贪婪')
    expect(sourceCollectionNameOf('alternative-fear-greed', 'en-US')).toBe('Fear & Greed')
    expect(sourceCollectionNameOf('coindesk-rss', 'zh-CN')).toBe('CoinDesk RSS')
    expect(sourceCollectionNameOf('not-a-source', 'zh-CN')).toBe('not-a-source')
  })

  it('角色名由装配方注入：缺角色名时不写流水行，不拿内部 id 冒充', () => {
    const deps = createSourceCollectionStreamLineDeps({
      roleNameOf: (actorKey, language) => actorKey === 'zodiac-monkey' ? (language === 'en-US' ? 'Monkey' : '申猴') : undefined
    })
    expect(deps.actorNameOf('coindesk-rss', 'zh-CN')).toBe('申猴')
    expect(deps.actorNameOf('coindesk-rss', 'en-US')).toBe('Monkey')
    expect(deps.actorNameOf('alternative-fear-greed', 'zh-CN')).toBe('')
    expect(deps.actorNameOf('not-a-source', 'zh-CN')).toBeUndefined()
  })

  it('未注入角色名时恒为无主代理人，不写任何流水行', () => {
    expect(NO_SOURCE_COLLECTION_STREAM_LINE_DEPS.actorNameOf('coindesk-rss', 'zh-CN')).toBeUndefined()
  })
})

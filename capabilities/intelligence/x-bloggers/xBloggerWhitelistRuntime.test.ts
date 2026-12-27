import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'
import { createRawRecordStore } from '@capabilities/data-sources'
import type { IntelligenceSourceDefinition } from '@capabilities/data-sources'

import { bloggerPostKeyOf, contentSigOfText } from '../contracts/bloggerValueVerdict'
import { xBloggerWhitelistPolicy } from '../contracts/xBloggerWhitelist'
import { createXBloggerWhitelistStore } from '../store/xBloggerWhitelistStore'
import { createXBloggersAdapter } from './xBloggersAdapter'
import { createBloggerFeedReader } from './bloggerFeedRead'
import { xBloggerRawRecordOf, type XBloggerPost } from './xBloggersParser'

const NOW = new Date('2026-12-24T05:00:00.000Z')
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function configWith(accounts: readonly Record<string, unknown>[]) {
  return {
    sourceId: 'x-bloggers', sourceName: 'X blogger posts', sourceGroup: 'mainstream-news',
    adapterType: 'rest-api-poller', executionMode: 'polling', enabled: true, category: 'mainstream-news',
    trustLevel: 'medium', language: 'en', collectionPreset: 'balanced', desiredRuntimeState: 'polling',
    parserStrategy: 'x-bloggers-v1', noisePolicy: 'balanced', scopePolicy: 'all', rawArchiveEnabled: true,
    retentionMode: 'balanced', autoReplayAfterParserUpgrade: true,
    adapterConfig: { apiBaseUrl: 'https://api.fxtwitter.com/2', accounts, maxAgeDays: 7, maxPostsPerPoll: 30, maxAccountsPerPoll: 20, maxRequestsPerRound: 20 }
  } as never
}

function definitionWith(accounts: readonly Record<string, unknown>[]): IntelligenceSourceDefinition {
  return {
    sourceId: 'x-bloggers', displayName: 'X blogger posts', sourceGroup: 'mainstream-news', adapterType: 'rest-api-poller',
    executionMode: 'polling', authMode: 'none', category: 'mainstream-news', trustLevel: 'medium', language: 'en',
    defaultCollectionPreset: 'balanced', defaultRetentionMode: 'balanced', defaultScopePolicy: 'all', supportsSentiment: false,
    supportsRunNow: true, supportsReplay: true, collectionOwner: 'adapter', sourceSpecificFields: [], visibility: 'visible',
    parserStrategy: 'x-bloggers-v1', adapterConfig: { apiBaseUrl: 'https://api.fxtwitter.com/2', accounts, maxAgeDays: 7 },
    readiness: 'live', sourceKind: 'social-sentiment', applicabilityMode: 'market-domain', focusMarkets: ['digital-assets']
  } as IntelligenceSourceDefinition
}

function post(id: string, handle = 'Cobie'): XBloggerPost {
  return {
    id, handle, postedAt: '2026-12-23T21:00:00.000Z', url: `https://x.com/${handle}/status/${id}`,
    text: `Opinion post ${id}`, mediaCount: 1
  }
}

describe('X 博主白名单：缺失用默认、保存后下一轮生效、读失败不回落默认、旧帖不追溯', () => {
  it('无文件按 entries 默认采集；保存新名单后下一轮只请求新 restId（不重启、不请求被删默认）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'xwl-runtime-'))
    dirs.push(dir)
    const store = createXBloggerWhitelistStore(join(dir, xBloggerWhitelistPolicy.fileName))
    const calls: string[] = []
    const adapter = createXBloggersAdapter({
      now: () => NOW,
      log: () => undefined,
      readWhitelist: () => store.readResult()
    })
    const fetchText = async (url: string) => {
      calls.push(url)
      return JSON.stringify({ code: 200, results: [] })
    }
    const defaults = [{ restId: '111', handle: 'old_a' }, { restId: '222', handle: 'old_b' }]
    await adapter.collect({ config: configWith(defaults), runId: 'r1', fetchText })
    expect(calls).toEqual([
      'https://api.fxtwitter.com/2/profile/id:111/media',
      'https://api.fxtwitter.com/2/profile/id:222/media'
    ])

    store.save({ accounts: [{ restId: '999', handle: 'new_user', label: 'New User' }] })
    calls.length = 0
    await adapter.collect({ config: configWith(defaults), runId: 'r2', fetchText })
    expect(calls).toEqual(['https://api.fxtwitter.com/2/profile/id:999/media'])
  })

  it('白名单文件损坏：采集抛 x-blogger-whitelist-unreadable 且不发任何请求（不回落默认 8）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'xwl-runtime-'))
    dirs.push(dir)
    const file = join(dir, xBloggerWhitelistPolicy.fileName)
    writeFileSync(file, '{bad', 'utf8')
    const store = createXBloggerWhitelistStore(file)
    const calls: string[] = []
    const adapter = createXBloggersAdapter({ now: () => NOW, log: () => undefined, readWhitelist: () => store.readResult() })
    await expect(adapter.collect({
      config: configWith([{ restId: '111', handle: 'old_a' }]),
      runId: 'r1',
      fetchText: async (url: string) => { calls.push(url); return JSON.stringify({ code: 200, results: [] }) }
    })).rejects.toThrow(/x-blogger-whitelist-unreadable:invalid-json/)
    expect(calls).toEqual([])
  })

  it('feed：读失败 → unavailable（不是 no-whitelist/空）；保存新名单后旧帖仍在（不按当前名单过滤）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'xwl-runtime-'))
    dirs.push(dir)
    const file = join(dir, xBloggerWhitelistPolicy.fileName)
    const store = createXBloggerWhitelistStore(file)
    const rawRecordStore = createRawRecordStore()
    const oldPost = post('1001', 'Cobie')
    expect(rawRecordStore.appendRawRecord(xBloggerRawRecordOf({
      config: { sourceId: 'x-bloggers' } as never, runId: 'r1', post: oldPost
    }))).toBeDefined()
    const definition = definitionWith([{ restId: '111', handle: 'Cobie' }])
    const reader = createBloggerFeedReader({
      rawRecordStore,
      resolveDefinition: () => definition,
      resolveProfile: async () => ({ profileId: 'p', sourceId: 'x-bloggers', enabled: true, collectionPreset: 'balanced', scopePolicy: 'all', rawArchiveEnabled: true, retentionMode: 'balanced', autoReplayAfterParserUpgrade: true, updatedAt: NOW.toISOString() }),
      now: () => NOW.toISOString(),
      readValueVerdicts: () => [{ postKey: bloggerPostKeyOf(oldPost.id), verdict: 'keep', contentSig: contentSigOfText(oldPost.text) }],
      readWhitelist: () => store.readResult()
    })
    // missing → 默认名单，旧帖可见。
    expect((await reader()).state).toBe('available')

    // 保存一份不含 Cobie 的新名单：旧帖仍按 7 天保留可见（不追溯、不撤回）。
    store.save({ accounts: [{ restId: '999', handle: 'new_user' }] })
    const afterSave = await reader()
    expect(afterSave.state).toBe('available')
    if (afterSave.state === 'available') expect(afterSave.items.map((item) => item.id)).toEqual(['1001'])

    // 文件损坏：feed unavailable，不画成 no-whitelist/空。
    writeFileSync(file, '{bad', 'utf8')
    expect(await reader()).toMatchObject({ state: 'unavailable', reason: 'x-blogger-whitelist-unreadable' })
  })
})

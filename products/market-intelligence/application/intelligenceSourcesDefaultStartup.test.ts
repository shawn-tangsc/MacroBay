import { describe, expect, it } from 'vitest'

import { createJobRuntime, type JobRuntime } from '@platform/jobs'

import { createIntelligenceSourcesService } from './intelligenceSourcesService'
import {createInMemoryProfileStorage } from '@capabilities/data-sources'
import { createSourceProfileStore } from '../service/intelligence/application/sourceServices'
import { createIntelligencePipeline } from './intelligencePipeline'
import { registerIntelligenceJobs } from '../service/intelligence/jobs/registerIntelligenceJobs'
import {createInMemoryIntelligenceCredentialStorage, createIntelligenceCredentialStore } from '@capabilities/data-sources'
import { intelligenceCollectJobId } from '@capabilities/data-sources'
import { getIntelligenceSourceDefinition } from '@capabilities/data-sources/browser'
import '../service/intelligence/application/sourceRegistryConfiguration.ts'
import { createDefaultSourceProfile } from '../service/intelligence/application/sourceServices'
import { NEWS_SENTIMENT_SOURCE_IDS } from '@capabilities/intelligence'
import type {IntelligenceSourceProfile } from '@capabilities/data-sources'

/**
 * 用户 2026-11-26：免费的源要「初始化就能用」。
 *
 * 默认值本身不够——运行时启动时只恢复**存过的** profile，没存过的源既不排期也不采集，
 * 界面却按默认 profile 画成开着。这组用例钉的是启动那一步真的把它们落成配置并排上采集。
 */
describe('a fresh install starts collecting the free sources by itself', () => {
  it('materialises every news sentiment source and schedules its collection', async () => {
    const jobRuntime = createJobRuntime()
    const store = createStore()
    const service = createService(jobRuntime, store)

    await service.initializeRuntime()

    const scheduled = jobRuntime.listSchedules().map((schedule) => schedule.id)
    for (const sourceId of NEWS_SENTIMENT_SOURCE_IDS) {
      const profile = await store.profileStore.getProfile(sourceId)
      expect(profile?.enabled, `${sourceId} 必须落成一条开着的 profile`).toBe(true)
      expect(scheduled, `${sourceId} 必须真的有采集排期`).toContain(intelligenceCollectJobId(sourceId))
    }
  })

  it('never overrides a source the reader switched off', async () => {
    const jobRuntime = createJobRuntime()
    const off = savedProfile('coindesk-rss', { enabled: false })
    const service = createService(jobRuntime, createStore([off]))

    await service.initializeRuntime()

    expect((await service.getDetail('coindesk-rss')).profile.enabled).toBe(false)
    expect(jobRuntime.listSchedules().map((schedule) => schedule.id))
      .not.toContain(intelligenceCollectJobId('coindesk-rss'))
  })

  it('leaves a maintenance-only free source without a profile', async () => {
    // 免费但今天没有读者可见产出的源（以太坊基金会博客、交易所状态页）按 2026-11-12 的口径默认不启动，
    // 启动也不该替读者写一条配置出来。
    const jobRuntime = createJobRuntime()
    const store = createStore()
    const service = createService(jobRuntime, store)

    await service.initializeRuntime()

    expect(await store.profileStore.getProfile('ethereum-foundation-blog')).toBeUndefined()
    expect(jobRuntime.listSchedules().map((schedule) => schedule.id))
      .not.toContain(intelligenceCollectJobId('ethereum-foundation-blog'))
  })
})

function savedProfile(sourceId: string, overrides: Partial<IntelligenceSourceProfile>): IntelligenceSourceProfile {
  const definition = getIntelligenceSourceDefinition(sourceId)!
  return { ...createDefaultSourceProfile(definition, '2026-11-26T00:00:00.000Z'), ...overrides }
}

function createStore(profiles: IntelligenceSourceProfile[] = []) {
  return { profileStore: createSourceProfileStore(createInMemoryProfileStorage(profiles)) }
}

function createService(jobRuntime: JobRuntime, store: ReturnType<typeof createStore>) {
  const pipeline = createIntelligencePipeline({ profileStore: store.profileStore })
  registerIntelligenceJobs(jobRuntime, { pipeline })
  return createIntelligenceSourcesService({
    profileStore: store.profileStore,
    pipeline,
    jobRuntime,
    credentialStore: createIntelligenceCredentialStore(createInMemoryIntelligenceCredentialStorage()),
    validateCredential: async () => ({ ok: true, message: 'Credential verified with provider.' })
  })
}

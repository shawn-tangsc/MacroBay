import { afterEach, describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'
import { ProductToolGuardError } from '@platform/ai/product-tools/capabilityTypes'

import {
  handleGetOperationsHealthTool,
  handleGetSourceDetailTool,
  handleGetTranslationStatusTool,
  handleListIntelligenceSourcesTool,
  setIntelligenceSourceOpsToolsPort
} from './intelligenceSourceOpsTools'

const profile = {
  profileId: 'profile-internal-1',
  sourceId: 'fred-rates-liquidity',
  enabled: true,
  credentialRef: 'credential-internal-ref',
  collectionPreset: 'balanced',
  scopePolicy: 'watchlist-priority',
  rawArchiveEnabled: true,
  retentionMode: 'balanced',
  autoReplayAfterParserUpgrade: false,
  sourceSpecificConfigJson: '{"apiKey":"placeholder-value"}',
  updatedAt: '2026-10-01T00:00:00.000Z'
}
const definition = {
  sourceId: 'fred-rates-liquidity',
  displayName: 'FRED rates & liquidity',
  sourceGroup: 'official-source',
  category: 'macro',
  visibility: 'visible',
  authMode: 'api-key',
  sourceSpecificFields: ['apiKey'],
  readinessNote: 'Reads the official daily series.'
}
const sourcesService = {
  listDefinitions: () => [definition] as never,
  listProfiles: async () => [profile] as never,
  getDetail: async (sourceId: string) => ({
    definition,
    profile: { ...profile, sourceId },
    runtimeConfig: {
      desiredRuntimeState: 'polling',
      pollingIntervalSec: 600
    },
    scheduleRule: {
      mode: 'interval',
      intervalSeconds: 600,
      anchor: 'last-complete',
      initialRunOnEnable: true
    },
    health: {
      sourceId,
      runtimeStatus: 'healthy',
      connectivityStatus: 'connected',
      workerStatus: 'live',
      lastSuccessAt: '2026-10-02T00:00:00.000Z',
      consecutiveFailures: 0,
      lastRunSummary: 'internal run summary',
      checkpointPreview: 'internal checkpoint',
      collectionGap: false
    },
    credentialStatus: {
      hasCredential: true,
      maskedPreview: 'sk-masked-preview',
      lastValidatedAt: '2026-10-02T00:00:00.000Z'
    }
  } as never)
}

const translationService = {
  getModuleStatus: vi.fn(async () => ({ pendingCount: 2, failedCount: 1, translatedCount: 10 })),
  getSettings: vi.fn(async () => ({
    autoTranslateEnabled: true,
    targetLocale: 'zh-CN',
    resolvedTargetLocale: 'zh-CN',
    providerId: 'openai',
    modelId: 'gpt-test',
    translateTitle: true,
    translateSummary: true,
    translateEvidenceExcerpt: false
  })),
  getStatus: vi.fn(async () => ({ item1: { state: 'translated' } }))
}

function bindPort() {
  setIntelligenceSourceOpsToolsPort({
    sourceRead: {
      productId: 'market-intelligence',
      jobRuntime: { listRecentRuns: () => [], listSchedules: () => [] } as unknown as JobRuntime,
      sources: {
        getOperationsHealth: async () => ({ sources: [{ runtimeStatus: 'healthy', consecutiveFailures: 0 }] }),
        listDefinitions: () => sourcesService.listDefinitions(),
        listProfiles: () => sourcesService.listProfiles(),
        getDetail: (sourceId) => sourcesService.getDetail(sourceId)
      }
    },
    translationStatus: translationService as never
  })
}

afterEach(() => {
  setIntelligenceSourceOpsToolsPort(undefined)
})

describe('source-capability handlers', () => {
  it('lists sources without any credential or free-form profile material', async () => {
    bindPort()
    const result = (await handleListIntelligenceSourcesTool({ includeDisabled: true })) as {
      state: string
      sources: Array<{ credentialStatus: { hasCredential: boolean }; domains: string[] }>
    }
    const serialized = JSON.stringify(result)

    expect(result.state).toBe('available')
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0].credentialStatus).toEqual({ hasCredential: true })
    expect(serialized).not.toContain('credentialRef')
    expect(serialized).not.toContain('sourceSpecificConfigJson')
    expect(serialized).not.toContain('maskedPreview')
    expect(serialized).not.toContain('profileId')
    expect(serialized).not.toContain('placeholder-value')
  })

  it('reports operations health through the bound source port', async () => {
    bindPort()
    const result = (await handleGetOperationsHealthTool({})) as { state: string; operations: Record<string, unknown> }
    expect(result.state).toBe('available')
    expect(result.operations).toMatchObject({ registeredSchedules: 0, runningJobs: 0, stuck: false })
  })

  it('projects source detail with health and runtime and keeps credentials out', async () => {
    bindPort()
    const result = (await handleGetSourceDetailTool({ sourceId: 'fred-rates-liquidity' })) as {
      state: string
      source: {
        credentialStatus: { hasCredential: boolean; lastValidatedAt?: string }
        health: Record<string, unknown>
        runtime: Record<string, unknown>
      }
    }
    const serialized = JSON.stringify(result)

    expect(result.state).toBe('available')
    expect(result.source.credentialStatus).toEqual({
      hasCredential: true,
      lastValidatedAt: '2026-10-02T00:00:00.000Z'
    })
    expect(result.source.health).toEqual({
      runtimeStatus: 'healthy',
      connectivityStatus: 'connected',
      lastSuccessAt: '2026-10-02T00:00:00.000Z',
      consecutiveFailures: 0,
      collectionGap: false
    })
    expect(Object.keys(result.source.health).sort()).toEqual([
      'collectionGap',
      'connectivityStatus',
      'consecutiveFailures',
      'lastSuccessAt',
      'runtimeStatus'
    ])
    expect(result.source.runtime).toEqual({
      desiredState: 'polling',
      pollingIntervalSec: 600,
      schedule: { mode: 'interval', intervalSeconds: 600 }
    })
    expect(Object.keys(result.source.runtime).sort()).toEqual([
      'desiredState',
      'pollingIntervalSec',
      'schedule'
    ])
    expect(serialized).not.toContain('credentialRef')
    expect(serialized).not.toContain('sourceSpecificConfigJson')
    expect(serialized).not.toContain('maskedPreview')
    expect(serialized).not.toContain('profileId')
    expect(serialized).not.toContain('placeholder-value')
    expect(serialized).not.toContain('workerStatus')
    expect(serialized).not.toContain('lastRunSummary')
  })

  it('answers an unknown source id with unavailable instead of throwing', async () => {
    bindPort()
    const result = (await handleGetSourceDetailTool({ sourceId: 'not-a-source' })) as { state: string }
    expect(result.state).toBe('unavailable')
  })

  it('does not reach the service when the input guard rejects the call', async () => {
    bindPort()
    const error = await handleGetSourceDetailTool({ sourceId: 'fred-rates-liquidity', extra: true }).catch(
      (caught: unknown) => caught
    )

    expect(error).toBeInstanceOf(ProductToolGuardError)
    expect((error as InstanceType<typeof ProductToolGuardError>).code).toBe('unexpected-property')
  })

  it('assembles translation status from the bound service', async () => {
    bindPort()
    const result = (await handleGetTranslationStatusTool({})) as {
      state: string
      module: Record<string, unknown>
      settings: Record<string, unknown>
      queue: Record<string, unknown>
    }
    expect(result.state).toBe('available')
    expect(result.module).toEqual({ pendingCount: 2, failedCount: 1, translatedCount: 10 })
    expect(result.settings).toEqual({
      autoTranslateEnabled: true,
      targetLocale: 'zh-CN',
      resolvedTargetLocale: 'zh-CN',
      providerId: 'openai',
      modelId: 'gpt-test',
      translateTitle: true,
      translateSummary: true,
      translateEvidenceExcerpt: false
    })
    expect(result.queue).toEqual({ item1: { state: 'translated' } })
  })

  it('fails closed with a named error when the port is not wired', async () => {
    setIntelligenceSourceOpsToolsPort(undefined)
    const error = await handleGetSourceDetailTool({ sourceId: 'x' }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ProductToolGuardError)
    expect((error as Error).message).toBe('intelligence-source-ops-tools-not-wired')
  })
})

import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ToolCallContext } from '@platform/ai/product-tools/capabilityTypes'
import type { AgentChangeLog } from '@platform/ai/product-tools/agentChangeLog'

import {
  handleConfigureIntelligenceSourceTool,
  handleConfigureTranslationTool,
  handleRequestSourceCredentialTool,
  setDataSourcesToolPorts
} from './sourceToolHandlers'

const context = {
  toolCallId: 'tool-call-1',
  productId: 'fixture-product',
  toolName: 'configure_intelligence_source',
  schemaVersion: 1,
  agentId: 'fixture-agent',
  agentSessionId: 'session-1',
  signal: new AbortController().signal,
  log: async () => undefined
} satisfies ToolCallContext

async function profile() {
  return {
    profileId: 'profile-1',
    sourceId: 'source-a',
    enabled: false,
    collectionPreset: 'balanced' as const,
    scopePolicy: 'all' as const,
    rawArchiveEnabled: false,
    retentionMode: 'balanced' as const,
    autoReplayAfterParserUpgrade: false,
    updatedAt: '2026-10-01T00:00:00.000Z'
  }
}

afterEach(() => setDataSourcesToolPorts(undefined))

describe('data-sources tool handlers', () => {
  it('keeps the strict action guard, runs the source write and records the audit row', async () => {
    const saved = vi.fn(async () => undefined)
    const setEnabled = vi.fn(async () => ({ state: 'saved' }))
    const append = vi.fn()
    setDataSourcesToolPorts({
      sourcesService: {
        listDefinitions: () => [{
          sourceId: 'source-a',
          displayName: 'Source A',
          authMode: 'api-key',
          sourceSpecificFields: ['apiKey']
        }],
        listProfiles: async () => [await profile()],
        saveProfile: saved,
        setEnabled,
        runNow: vi.fn(),
        testConnection: vi.fn()
      } as never,
      retryItemAssessment: vi.fn(),
      audit: { openChangeLog: () => ({ append } as unknown as AgentChangeLog) },
      translationService: undefined
    })

    await expect(handleConfigureIntelligenceSourceTool({
      action: 'set-enabled',
      sourceId: 'source-a',
      enabled: true,
      credentialRef: 'secret'
    }, context)).rejects.toMatchObject({ code: 'invalid-action-fields' })
    expect(setEnabled).not.toHaveBeenCalled()

    await expect(handleConfigureIntelligenceSourceTool({
      action: 'set-enabled',
      sourceId: 'source-a',
      enabled: true
    }, context)).resolves.toMatchObject({ state: 'saved', sourceId: 'source-a', enabled: true })
    expect(setEnabled).toHaveBeenCalledWith({ sourceId: 'source-a', enabled: true })
    expect(append).toHaveBeenCalledTimes(1)
  })

  it('hands credential entry to the product from the call context, not a hard-coded id', async () => {
    setDataSourcesToolPorts({
      sourcesService: {
        listDefinitions: () => [{
          sourceId: 'source-a',
          displayName: 'Source A',
          authMode: 'api-key',
          sourceSpecificFields: ['apiKey']
        }],
        listProfiles: async () => [],
        saveProfile: vi.fn(),
        setEnabled: vi.fn(),
        runNow: vi.fn(),
        testConnection: vi.fn()
      } as never,
      retryItemAssessment: vi.fn(),
      audit: undefined,
      translationService: undefined
    })
    await expect(handleRequestSourceCredentialTool({ sourceId: 'source-a' }, context)).resolves.toEqual({
      handoff: 'credential-entry',
      sourceId: 'source-a',
      settingsDrawer: { productId: 'fixture-product', menuId: 'sources' },
      fields: ['apiKey']
    })
  })

  it('guards and routes the translation settings write', async () => {
    const saveSettings = vi.fn(async () => undefined)
    setDataSourcesToolPorts({
      sourcesService: undefined,
      retryItemAssessment: undefined,
      audit: { openChangeLog: () => ({ append: vi.fn() } as unknown as AgentChangeLog) },
      translationService: {
        getSettings: async () => ({
          autoTranslateEnabled: false,
          targetLocale: 'follow-app',
          translateTitle: false,
          translateSummary: false,
          translateEvidenceExcerpt: false,
          updatedAt: '2026-10-01T00:00:00.000Z'
        }),
        saveSettings,
        queueMissing: vi.fn(),
        retryFailed: vi.fn()
      } as never
    })

    await expect(handleConfigureTranslationTool({ action: 'save-settings' }, context))
      .rejects.toMatchObject({ code: 'invalid-action-fields' })
    await expect(handleConfigureTranslationTool({
      action: 'save-settings',
      autoTranslateEnabled: true
    }, context)).resolves.toMatchObject({ state: 'saved' })
    expect(saveSettings).toHaveBeenCalledWith({ autoTranslateEnabled: true })
  })

  it('builds the audit change log from the unified ports dataDir when no audit port is injected', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'data-sources-audit-'))
    try {
      const setEnabled = vi.fn(async () => ({ state: 'saved' }))
      setDataSourcesToolPorts({
        dataDir,
        sourcesService: {
          listDefinitions: () => [{
            sourceId: 'source-a',
            displayName: 'Source A',
            authMode: 'api-key',
            sourceSpecificFields: ['apiKey']
          }],
          listProfiles: async () => [await profile()],
          saveProfile: vi.fn(),
          setEnabled,
          runNow: vi.fn(),
          testConnection: vi.fn()
        } as never,
        retryItemAssessment: vi.fn()
      })

      await expect(handleConfigureIntelligenceSourceTool({
        action: 'set-enabled',
        sourceId: 'source-a',
        enabled: true
      }, context)).resolves.toMatchObject({ state: 'saved', sourceId: 'source-a', enabled: true })
      expect(setEnabled).toHaveBeenCalledWith({ sourceId: 'source-a', enabled: true })
      expect(existsSync(join(dataDir, 'agent-change-log.sqlite'))).toBe(true)
    } finally {
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})

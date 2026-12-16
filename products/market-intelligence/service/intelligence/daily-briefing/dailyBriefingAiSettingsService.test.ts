import { describe, expect, it } from 'vitest'

import { createDailyBriefingAiSettingsService } from './dailyBriefingAiSettingsService'
import { createDailyBriefingAiSettingsStore, createInMemoryDailyBriefingAiSettingsStorage } from './dailyBriefingAiSettingsStore'

const providers = [
  { id: 'p', enabled: true, baseUrl: 'https://p', apiKey: 'k', models: [{ id: 'm', capabilities: { chat: true } }] },
  { id: 'p2', enabled: true, baseUrl: 'https://p2', apiKey: 'k', models: [{ id: 'm2', capabilities: { chat: true } }] }
]
const deps = {
  getProviderState: async () => ({ providers }) as never
}

/** A provider the agent runtime can call: enabled, keyed, Messages endpoint and capability flag. */
function agentProvider(id: string, modelId: string, enabled = true) {
  return {
    id,
    enabled,
    baseUrl: `https://${id}`,
    apiKey: 'k',
    endpoints: [{ id: 'messages', protocol: 'messages', baseUrl: `https://${id}` }],
    models: [{ id: modelId, capabilities: { chat: true, agentRuntimes: { claudeCode: true } } }]
  }
}

const editorSettings = (providerId: string, modelId: string, editorialEnabled = true) => ({
  editorialEnabled, providerId, modelId, webSearchEnabled: false, updatedAt: '2026-10-30T00:00:00.000Z'
})

function seededStore() {
  return createDailyBriefingAiSettingsStore(createInMemoryDailyBriefingAiSettingsStorage(), () => '2026-10-30T01:00:00.000Z')
}

function service() {
  return createDailyBriefingAiSettingsService({
    store: createDailyBriefingAiSettingsStore(createInMemoryDailyBriefingAiSettingsStorage(), () => '2026-10-30T01:00:00.000Z'),
    ...deps
  })
}

describe('daily briefing AI settings service', () => {
  it('shows the editorial default and saves a custom model', async () => {
    const api = service()
    expect(await api.getView()).toEqual({
      settings: { editorialEnabled: true, providerId: '', modelId: '', webSearchEnabled: false },
      resolved: { state: 'agent-session' },
      webSearchSupported: false
    })
    expect(await api.save({ providerId: 'p2', modelId: 'm2' })).toMatchObject({
      settings: { editorialEnabled: true, providerId: 'p2', modelId: 'm2', webSearchEnabled: false },
      resolved: { state: 'agent', providerId: 'p2', modelId: 'm2', source: 'custom' }
    })
  })

  it('reports server-side web search support for a callable custom model', async () => {
    const official = {
      id: 'anthropic',
      enabled: true,
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'k',
      endpoints: [{ protocol: 'messages', baseUrl: 'https://api.anthropic.com' }],
      models: [{ id: 'claude-sonnet-4-5', capabilities: { chat: true, agentRuntimes: { claudeCode: true } } }]
    }
    const store = seededStore()
    await store.save(editorSettings('anthropic', 'claude-sonnet-4-5'))
    const api = createDailyBriefingAiSettingsService({
      store,
          getProviderState: async () => ({ providers: [...providers, official] }) as never
    })

    expect((await api.getView()).webSearchSupported).toBe(true)

    const thirdPartyStore = seededStore()
    await thirdPartyStore.save(editorSettings('tokenrhythm', 'model'))
    const thirdParty = createDailyBriefingAiSettingsService({
      store: thirdPartyStore,
          getProviderState: async () => ({ providers: [
        { id: 'tokenrhythm', enabled: true, baseUrl: 'https://tokenrhythm.studio', apiKey: 'k', endpoints: [{ protocol: 'messages', baseUrl: 'https://tokenrhythm.studio' }], models: [{ id: 'model', capabilities: { chat: true, agentRuntimes: { claudeCode: true } } }] }
      ] }) as never
    })
    expect((await thirdParty.getView()).webSearchSupported).toBe(false)
  })

  it('turns off into the fact layer and refuses a half-bound model', async () => {
    const api = service()
    expect((await api.save({ editorialEnabled: false })).resolved).toEqual({ state: 'disabled' })
    await expect(api.save({ providerId: 'p' })).rejects.toThrow('daily-briefing-model-half-bound')
  })

  it('runs the Rabbit DSH agent session without a platform default model when no custom model is set', async () => {
    const store = seededStore()
    const api = createDailyBriefingAiSettingsService({
      store,
      getProviderState: async () => ({ providers: [agentProvider('p', 'm')] }) as never
    })

    expect(await api.ensureAgentModel()).toEqual({ state: 'agent-session' })
  })

  it('does not fall back to a platform default agent model when the custom model is unavailable', async () => {
    const store = seededStore()
    await store.save(editorSettings('p2', 'm2'))
    const api = createDailyBriefingAiSettingsService({
      store,
      getProviderState: async () => ({ providers: [agentProvider('p', 'm'), agentProvider('p2', 'm2', false)] }) as never
    })

    expect(await api.ensureAgentModel()).toEqual({ state: 'unavailable', reason: 'default-unavailable' })
  })

  it('keeps a callable custom model', async () => {
    const store = seededStore()
    await store.save(editorSettings('p2', 'm2'))
    const api = createDailyBriefingAiSettingsService({
      store,
          getProviderState: async () => ({ providers: [agentProvider('p', 'm'), agentProvider('p2', 'm2')] }) as never
    })

    expect(await api.ensureAgentModel()).toEqual({ state: 'agent', providerId: 'p2', modelId: 'm2', source: 'custom' })
  })

  it('reports disabled when AI editing is off', async () => {
    const store = seededStore()
    await store.save(editorSettings('p2', 'm2', false))
    const api = createDailyBriefingAiSettingsService({
      store,
          getProviderState: async () => ({ providers: [agentProvider('p', 'm'), agentProvider('p2', 'm2')] }) as never
    })

    expect(await api.ensureAgentModel()).toEqual({ state: 'disabled' })
  })
})

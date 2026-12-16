import { resolveConfiguredModel } from '@platform/ai/model-defaults/configuredDefaultModel'
import { supportsAnthropicServerWebSearch } from '@platform/ai/providers/providerServerTools'
import type { ModelProvider } from '@platform/ai/providers/modelProviderTypes'

import {
  applyDailyBriefingAiSettingsPatch,
  isDailyBriefingModelSet,
  type DailyBriefingAiSettings,
  type DailyBriefingAiSettingsPatch
} from '../schema/dailyBriefingAiSettings'
import type { DailyBriefingEditorialModel } from './dailyBriefingAiSettings'
import type { DailyBriefingAiSettingsStore } from './dailyBriefingAiSettingsStore'

export type DailyBriefingAiSettingsView = Readonly<{
  settings: Readonly<{ editorialEnabled: boolean; providerId: string; modelId: string; webSearchEnabled: boolean; webSearchAuthorizedAt?: string }>
  resolved: DailyBriefingEditorialModel
  /**
   * Whether the model that will actually run the editor agent can take Anthropic server-side web
   * tools. `false` means WebSearch/WebFetch must not be granted: the endpoint would reject the
   * request (third-party messages endpoints return `400 tools.0.input_schema`).
   */
  webSearchSupported: boolean
}>

export type DailyBriefingAiSettingsService = Readonly<{
  getView: () => Promise<DailyBriefingAiSettingsView>
  save: (patch: DailyBriefingAiSettingsPatch) => Promise<DailyBriefingAiSettingsView>
  /**
   * The model the editor agent must run now, resolved against the same single settings choice.
   *
   * A custom model that stopped being callable resolves to the platform default agent model — the
   * model an unbound agent would use — so the next session cannot open on the stale, uncallable
   * choice. `disabled` / `unavailable` mean "keep the fact layer".
   */
  ensureAgentModel: () => Promise<DailyBriefingEditorialModel>
}>

export function createDailyBriefingAiSettingsService(deps: Readonly<{
  store: DailyBriefingAiSettingsStore
  now?: () => string
  getProviderState?: () => Promise<import('@platform/ai/providers/modelProviderTypes').ProviderState>
}>): DailyBriefingAiSettingsService {
  const now = deps.now ?? (() => new Date().toISOString())

  async function view(settings: DailyBriefingAiSettings): Promise<DailyBriefingAiSettingsView> {
    const agentModel = await resolveAgentModel(settings)
    return Object.freeze({
      settings: Object.freeze({
        editorialEnabled: settings.editorialEnabled,
        providerId: settings.providerId,
        modelId: settings.modelId,
        webSearchEnabled: settings.webSearchEnabled,
        ...(settings.webSearchAuthorizedAt ? { webSearchAuthorizedAt: settings.webSearchAuthorizedAt } : {})
      }),
      resolved: agentModel.model,
      webSearchSupported: agentModel.webSearchSupported
    })
  }

  /**
   * 日报 AI 写稿走卯兔的 DSH 会话：平台不再用默认智能体模型校验/记录模型。
   * 仅当读者在日报设置里显式选了自定义模型时，仍把它解析出来用于记录与网络工具能力判断；
   * 没选 / 选的自定义模型不可用时，直接走卯兔会话（DSH 决定模型）。
   */
  async function resolveAgentModel(settings: DailyBriefingAiSettings): Promise<{
    model: DailyBriefingEditorialModel
    webSearchSupported: boolean
  }> {
    if (!settings.editorialEnabled) {
      return { model: Object.freeze({ state: 'disabled' as const }), webSearchSupported: false }
    }
    if (!isDailyBriefingModelSet(settings) || deps.getProviderState === undefined) {
      return { model: Object.freeze({ state: 'agent-session' as const }), webSearchSupported: false }
    }
    try {
      const state = await deps.getProviderState()
      const custom = resolveConfiguredModel({
        value: `${settings.providerId}:${settings.modelId}`,
        providers: state.providers,
        isModelAcceptable: (_provider, model) => model.capabilities.chat === true
      })
      if (custom.ok) {
        return {
          model: Object.freeze({
            state: 'agent' as const,
            providerId: custom.ref.providerId,
            modelId: custom.ref.modelId,
            source: 'custom' as const
          }),
          webSearchSupported: providerSupportsWebSearch(state.providers, custom.ref.providerId)
        }
      }
      return { model: Object.freeze({ state: 'unavailable' as const, reason: 'default-unavailable' as const }), webSearchSupported: false }
    } catch {
      return { model: Object.freeze({ state: 'unavailable' as const, reason: 'default-unavailable' as const }), webSearchSupported: false }
    }
  }

  async function ensureAgentModel(): Promise<DailyBriefingEditorialModel> {
    const settings = await deps.store.getSettings()
    return (await resolveAgentModel(settings)).model
  }

  return {
    async getView() {
      return view(await deps.store.getSettings())
    },
    async save(patch) {
      const current = await deps.store.getSettings()
      const next = applyDailyBriefingAiSettingsPatch(current, patch, now())
      const saved = await deps.store.save(next)
      return view(saved)
    },
    ensureAgentModel
  }
}

function providerSupportsWebSearch(providers: readonly ModelProvider[], providerId: string): boolean {
  const provider = providers.find((item) => item.id === providerId)
  return provider ? supportsAnthropicServerWebSearch(provider) : false
}

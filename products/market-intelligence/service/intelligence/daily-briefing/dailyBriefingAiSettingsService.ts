import {
  applyDailyBriefingAiSettingsPatch,
  type DailyBriefingAiSettings,
  type DailyBriefingAiSettingsPatch
} from '../schema/dailyBriefingAiSettings'
import type { DailyBriefingAiSettingsStore } from './dailyBriefingAiSettingsStore'

export type DailyBriefingAiSettingsView = Readonly<{
  settings: Readonly<{ editorialEnabled: boolean; webSearchEnabled: boolean; webSearchAuthorizedAt?: string }>
  /**
   * 日报写稿固定走卯兔的 DSH 会话，模型由 DSH 决定；界面不再选模型，补查统一走平台 Web Search。
   * 平台不向 DSH 授予 Anthropic 内置服务端搜索工具，因此这里恒为 `false`。
   */
  webSearchSupported: boolean
}>

export type DailyBriefingAiSettingsService = Readonly<{
  getView: () => Promise<DailyBriefingAiSettingsView>
  save: (patch: DailyBriefingAiSettingsPatch) => Promise<DailyBriefingAiSettingsView>
}>

export function createDailyBriefingAiSettingsService(deps: Readonly<{
  store: DailyBriefingAiSettingsStore
  now?: () => string
}>): DailyBriefingAiSettingsService {
  const now = deps.now ?? (() => new Date().toISOString())

  async function view(settings: DailyBriefingAiSettings): Promise<DailyBriefingAiSettingsView> {
    return Object.freeze({
      settings: Object.freeze({
        editorialEnabled: settings.editorialEnabled,
        webSearchEnabled: settings.webSearchEnabled,
        ...(settings.webSearchAuthorizedAt ? { webSearchAuthorizedAt: settings.webSearchAuthorizedAt } : {})
      }),
      webSearchSupported: false
    })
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
    }
  }
}

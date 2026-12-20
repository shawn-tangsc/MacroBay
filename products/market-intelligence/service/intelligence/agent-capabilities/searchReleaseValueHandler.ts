/** 产品旧路径转发壳（2026-12-20）：`search_release_value` handler 已迁入 `capabilities/event-watch/tools/`。 */
import {
  handleSearchReleaseValue as handleCapabilitySearchReleaseValue,
  type SearchReleaseValueOutput
} from '@capabilities/event-watch'
import { getModulePlatformHooks } from '../intelligenceModuleEnvironment'
import type { ReadHandlerDeps } from './readHandlerContracts'

export type { SearchReleaseValueInput, SearchReleaseValueOutput } from '@capabilities/event-watch'

export async function handleSearchReleaseValue(
  input: unknown,
  deps: ReadHandlerDeps
): Promise<SearchReleaseValueOutput> {
  return handleCapabilitySearchReleaseValue(input, {
    hooks: getModulePlatformHooks(),
    getSettingsView: () => deps.intelligenceModule.dailyBriefingAiSettings.getView()
  })
}

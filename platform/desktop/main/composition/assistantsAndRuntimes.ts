import type { createWebSearchService } from '../../../ai/web-search/runtime/WebSearchService'

/**
 * 产品侧只看一个平台判据：Web 搜索与正文抓取的供应商是否就绪。
 *
 * 旧助手与 Claude 运行时已退出启动链；这一片不再构造驱动、会话或技能运行时。
 */
export type AssistantsAndRuntimesPorts = Readonly<{
  webSearchService: ReturnType<typeof createWebSearchService>
}>

export type AssistantsAndRuntimes = Readonly<{
  isAgentWebSearchProviderReady: () => Promise<boolean>
}>

export function createAssistantsAndRuntimes(ports: AssistantsAndRuntimesPorts): AssistantsAndRuntimes {
  const { webSearchService } = ports
  const isAgentWebSearchProviderReady = async (): Promise<boolean> => {
    const [settings, providers] = await Promise.all([webSearchService.getSettings(), webSearchService.listProviderViews()])
    const search = providers.find((provider) => provider.id === settings.defaultSearchProviderId)
    const fetch = providers.find((provider) => provider.id === settings.defaultFetchProviderId)
    return Boolean(search?.enabled && (search.id === 'fetch' || search.hasApiKey) && fetch?.enabled)
  }
  return { isAgentWebSearchProviderReady }
}

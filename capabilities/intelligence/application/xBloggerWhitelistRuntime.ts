import { getIntelligenceSourceDefinition } from '@capabilities/data-sources/browser'

import {
  xBloggerWhitelistDefaultsFromConfig,
  type XBloggerAccountResolveResult,
  type XBloggerWhitelistAccount,
  type XBloggerWhitelistReadResult,
  type XBloggerWhitelistSaveResult
} from '../contracts/xBloggerWhitelist'
import type { XBloggerWhitelistStore } from '../store/xBloggerWhitelistStore'
import { createXBloggerAccountResolver } from '../x-bloggers/xBloggerAccountResolver'
import { createXBloggersAdapter } from '../x-bloggers/xBloggersAdapter'
import { xArticlesApiBaseUrlOf } from '../x-articles/xArticlesText'

/**
 * X 博主白名单运行时块（架构设计 §3.3）：白名单文件 store + 解析器 + 带 readWhitelist 的 x-bloggers
 * 适配器。生产由 self runtime 构造并统一注入采集/探针/hasAdapter/feed；不设全局可变单例。
 */
export function createXBloggerWhitelistRuntime(input: Readonly<{
  store: XBloggerWhitelistStore
  fetchText: (url: string, sourceId: string) => Promise<string>
}>): Readonly<{
  readResult: () => XBloggerWhitelistReadResult
  defaults: () => readonly XBloggerWhitelistAccount[]
  resolve: (handle: string) => Promise<XBloggerAccountResolveResult>
  save: (accounts: readonly unknown[]) => XBloggerWhitelistSaveResult
  adapter: ReturnType<typeof createXBloggersAdapter>
}> {
  const store = input.store
  const defaults = (): readonly XBloggerWhitelistAccount[] => {
    const definition = getIntelligenceSourceDefinition('x-bloggers')
    return definition === undefined ? Object.freeze([]) : xBloggerWhitelistDefaultsFromConfig(definition.adapterConfig.accounts)
  }
  const resolve = createXBloggerAccountResolver({
    fetchText: input.fetchText,
    apiBaseUrl: () => {
      const definition = getIntelligenceSourceDefinition('x-bloggers')
      return definition === undefined ? undefined : xArticlesApiBaseUrlOf(definition.adapterConfig)
    }
  })
  const adapter = createXBloggersAdapter({ readWhitelist: () => store.readResult() })
  return Object.freeze({
    readResult: () => store.readResult(),
    defaults,
    resolve,
    save: (accounts) => store.save({ accounts }),
    adapter
  })
}

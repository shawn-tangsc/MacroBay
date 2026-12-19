import { createContext, useContext, type ReactNode } from 'react'

import type { SourcesUiRuntime, SourcesUiSiteRuntime } from '@capabilities/data-sources'

const SiteContext = createContext<SourcesUiSiteRuntime | undefined>(undefined)
const ItemContext = createContext<SourcesUiRuntime | undefined>(undefined)

function hasItemPorts(runtime: SourcesUiSiteRuntime | SourcesUiRuntime): runtime is SourcesUiRuntime {
  return 'modulesForBusiness' in runtime.market
}

/**
 * 把产品注入的端口交给配置页组件树。产品挂载处包一层；能力层内部不构造运行时。
 */
export function SourcesUiProvider({ runtime, children }: Readonly<{
  runtime: SourcesUiSiteRuntime | SourcesUiRuntime
  children?: ReactNode
}>): React.ReactElement {
  const full = hasItemPorts(runtime) ? runtime : undefined
  return <SiteContext.Provider value={runtime}>
    <ItemContext.Provider value={full}>{children}</ItemContext.Provider>
  </SiteContext.Provider>
}

/** 站点级组件（来源树 / 详情 / 运行日志）读这一份。 */
export function useSourcesSiteUi(): SourcesUiSiteRuntime {
  const runtime = useContext(SiteContext)
  if (runtime === undefined) {
    throw new Error('SourcesUiProvider is missing: the data-sources UI must be mounted with a runtime.')
  }
  return runtime
}

/** 能力包设置面的业务展示件（源项级）读这一份。 */
export function useSourcesUi(): SourcesUiRuntime {
  const runtime = useContext(ItemContext)
  if (runtime === undefined) {
    throw new Error('SourcesUiProvider (item-level) is missing: the data-sources UI must be mounted with a full runtime.')
  }
  return runtime
}

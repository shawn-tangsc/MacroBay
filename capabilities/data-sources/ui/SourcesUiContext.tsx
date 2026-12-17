import { createContext, useContext, type ReactNode } from 'react'

import type { SourcesUiRuntime } from '@capabilities/data-sources'

const SourcesUiContext = createContext<SourcesUiRuntime | undefined>(undefined)

/**
 * 把产品注入的端口交给配置页组件树。产品挂载处包一层；能力层内部不构造运行时。
 */
export function SourcesUiProvider({ runtime, children }: Readonly<{
  runtime: SourcesUiRuntime
  children?: ReactNode
}>): React.ReactElement {
  return <SourcesUiContext.Provider value={runtime}>{children}</SourcesUiContext.Provider>
}

export function useSourcesUi(): SourcesUiRuntime {
  const runtime = useContext(SourcesUiContext)
  if (runtime === undefined) {
    throw new Error('SourcesUiProvider is missing: the data-sources UI must be mounted with a runtime.')
  }
  return runtime
}

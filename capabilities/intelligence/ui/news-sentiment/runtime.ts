import { createContext, createElement, useContext, type ReactNode } from 'react'

import type { NewsSentimentClientPort } from '../../contracts/newsSentimentUiContracts'

/**
 * 舆情渲染层的运行时（2026-12-19）：产品在挂载处注入，能力包不 import 任何产品实现。
 * 旧舆情抽屉及其 AI 解读面板已删：只余 `text` 与 `sentimentClient`（卡片读口）。
 */
export type NewsSentimentTextResolver = (
  key: string,
  params?: Readonly<Record<string, string | number>>
) => string

export type NewsSentimentUiRuntime = Readonly<{
  text: NewsSentimentTextResolver
  sentimentClient: NewsSentimentClientPort
}>

const NewsSentimentUiContext = createContext<NewsSentimentUiRuntime | undefined>(undefined)

/** 把产品注入的运行时交给舆情组件树。挂载处包一层；能力层内部不构造运行时。 */
export function NewsSentimentUiProvider({ runtime, children }: Readonly<{
  runtime: NewsSentimentUiRuntime
  children?: ReactNode
}>): React.ReactElement {
  return createElement(NewsSentimentUiContext.Provider, { value: runtime }, children)
}

export function useNewsSentimentUi(): NewsSentimentUiRuntime {
  const runtime = useContext(NewsSentimentUiContext)
  if (runtime === undefined) {
    throw new Error('NewsSentimentUiProvider is missing: the news-sentiment UI must be mounted with a runtime.')
  }
  return runtime
}

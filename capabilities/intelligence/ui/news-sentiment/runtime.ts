import { createContext, createElement, useContext, type ComponentType, type ReactNode } from 'react'

import type {
  NewsInterpretationCopy,
  NewsInterpretationPort,
  NewsInterpretationSectionProps,
  NewsSentimentClientPort
} from '../../contracts/newsSentimentUiContracts'

/**
 * 舆情渲染层的运行时（2026-12-19）：产品在挂载处注入，能力包不 import 任何产品实现。
 *
 * 五项各自只有一份来源：
 * - `text`：完整点分键 → 句子（产品 `resolveProductTextKey` 同源解析器，未知键返回空串）；
 * - `sentimentClient`：舆情读写口（产品 `NewsSentimentClient` 实现，7 个方法）；
 * - `interpretationClient`：解读读 / 请求 / 摘要三个口，实现与码表留产品；
 * - `interpretationCopy`：结果码 → 句子键 + 动作 token（产品 `newsInterpretationResultCopy`）；
 * - `aiInterpretationSlot`：可选的「AI 解读」小节组件；缺省整节不画。
 */
export type NewsSentimentTextResolver = (
  key: string,
  params?: Readonly<Record<string, string | number>>
) => string

export type NewsSentimentUiRuntime = Readonly<{
  text: NewsSentimentTextResolver
  sentimentClient: NewsSentimentClientPort
  interpretationClient: NewsInterpretationPort
  interpretationCopy: NewsInterpretationCopy
  aiInterpretationSlot?: ComponentType<NewsInterpretationSectionProps>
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

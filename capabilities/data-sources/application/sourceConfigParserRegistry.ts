/**
 * 源运行时配置解析器端口（G11-1 阶段 1）。
 *
 * 框架只保留通用配置解析；某个源/域的集合预设（如宏观的 6h/2h、ETF 的 10 分钟刷新）由能力/产品
 * 注册 `configParser`。解析器返回 `undefined` 表示不认领该源，交给下一个/通用规则。
 * 没有任何解析器认领时按通用配置处理，并在运行时日志记明（见 `sourceRuntimeConfig`）。
 */
import type {
  IntelligenceCollectionPreset,
  IntelligenceSourceDefinition,
  IntelligenceSourceProfile
} from '../schema/intelligenceSource'

export type SourceConfigParserInput = Readonly<{
  definition: IntelligenceSourceDefinition
  profile: IntelligenceSourceProfile
  hasCredential: boolean
}>

export type SourceConfigParserResult = Readonly<{
  collectionPreset: IntelligenceCollectionPreset
  /** `undefined` = 这个源没有轮询间隔（例如手动或 websocket），不是回落通用值。 */
  pollingIntervalSec?: number
}>

export type SourceConfigParser = (input: SourceConfigParserInput) => SourceConfigParserResult | undefined

const parsers: SourceConfigParser[] = []

export function registerSourceConfigParser(parser: SourceConfigParser): void {
  parsers.push(parser)
}

export function resolveRegisteredSourceConfigParser(input: SourceConfigParserInput): SourceConfigParserResult | undefined {
  for (const parser of parsers) {
    const result = parser(input)
    if (result !== undefined) return result
  }
  return undefined
}

/** 用例清理：注册表是进程级单例。 */
export function resetSourceConfigParsersForTests(): void {
  parsers.length = 0
}

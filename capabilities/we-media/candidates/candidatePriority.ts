import { INTERNAL_ANALYSIS_SOURCE_REF_PREFIXES } from '../contracts/postAnalysisEvidence'

/**
 * §9.46.2 内部分析观点候选的唯一识别规则（SQL 与 TS 共用同一组常量）：
 * `pool='view'` 且 `providerId` 是四家之一且 `sourceRef` 以三前缀之一开头。
 * 旧申猴 `square-hot-topic:` 也带 sourceKind='analysis'，不能只看 sourceKind；
 * 丑牛 `calendar-broadcast:` 是素材（pool='material'），本规则不认。
 */
export const INTERNAL_ANALYSIS_GATE_PROVIDER_IDS = [
  'zodiac-dragon', 'zodiac-dog', 'zodiac-rooster', 'zodiac-ox'
] as const

export type InternalAnalysisGateIdentity = Readonly<{
  pool?: string | null
  providerId?: string | null
  sourceRef?: string | null
}>

export function isInternalAnalysisGateCandidate(input: InternalAnalysisGateIdentity): boolean {
  if (input.pool !== 'view') return false
  if (typeof input.providerId !== 'string'
    || !(INTERNAL_ANALYSIS_GATE_PROVIDER_IDS as readonly string[]).includes(input.providerId)) return false
  if (typeof input.sourceRef !== 'string') return false
  return INTERNAL_ANALYSIS_SOURCE_REF_PREFIXES.some((prefix) => input.sourceRef!.startsWith(prefix))
}

function columnSql(alias: string, column: string): string {
  return alias === '' ? column : `${alias}.${column}`
}

/** 同一规则的 SQL 谓词；返回带绑定参数的片段，不能直接拼用户输入。 */
export function internalAnalysisGateSql(alias = ''): Readonly<{
  sql: string
  params: readonly string[]
}> {
  const pool = columnSql(alias, 'pool')
  const provider = columnSql(alias, 'provider_id')
  const sourceRef = columnSql(alias, 'source_ref')
  const providerPlaceholders = INTERNAL_ANALYSIS_GATE_PROVIDER_IDS.map(() => '?').join(', ')
  const prefixClauses = INTERNAL_ANALYSIS_SOURCE_REF_PREFIXES.map((prefix) =>
    `substr(${sourceRef}, 1, ${String(prefix.length)}) = ?`).join(' or ')
  return Object.freeze({
    sql: `(${pool} = 'view' and ${provider} in (${providerPlaceholders}) and (${prefixClauses}))`,
    params: Object.freeze([
      ...INTERNAL_ANALYSIS_GATE_PROVIDER_IDS,
      ...INTERNAL_ANALYSIS_SOURCE_REF_PREFIXES
    ])
  })
}

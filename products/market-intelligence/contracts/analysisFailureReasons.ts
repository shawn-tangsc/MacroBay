/**
 * 每一段输出契约要求的键名（读者要的「这一块要求写什么」）。
 *
 * 只写形状，不写文案：界面拿它拼句子，服务侧的提示词示例是同一份事实的另一处写法，
 * 两边由 `analysisOutputShapeSections.guard.test.ts` 对住——表里多一个少一个，那条用例先红。
 */
export const analysisOutputShapeSections = Object.freeze({
  conclusion: Object.freeze(['direction', 'summary', 'change', 'causalChain', 'conditions', 'macro', 'evidenceStrength', 'dataGaps']),
  knownFacts: Object.freeze(['factId', 'statement', 'evidenceRefIds']),
  transmissionHypotheses: Object.freeze(['statement', 'evidenceRefIds']),
  marketReaction: Object.freeze(['statement', 'factIds', 'evidenceRefIds']),
  supportingEvidence: Object.freeze(['statement', 'evidenceRefId']),
  counterEvidence: Object.freeze(['statement', 'evidenceRefId']),
  scenarios: Object.freeze(['asset', 'horizon', 'baseCase', 'conditions', 'invalidation', 'status']),
  directions: Object.freeze(['horizon', 'direction', 'rationale', 'confidence', 'evidenceRefIds']),
  nextCatalysts: Object.freeze(['statement', 'evidenceRefIds', 'calendarEventKey']),
  dataCaveats: Object.freeze([]),
  evidenceRefs: Object.freeze([]),
  divergences: Object.freeze(['pairId', 'stance'])
} as const)

import { MARKET_ANALYSIS_ERROR_CODES } from '@capabilities/briefing/browser'
import { analysisFailureDetailCodes } from '../service/intelligence/analysis/analysisFailureDetail'
import { analysisValidationRules } from '../service/intelligence/analysis/analysisValidationRules'

export type AnalysisOutputShapeSection = keyof typeof analysisOutputShapeSections

/** 一次失败的**可解释形状**；文案不在这里，界面按 `kind` 取句子。 */
export type AnalysisFailureReason =
  /** 模型把某一整块写错了：说出块名与它要求的键。 */
  | Readonly<{ kind: 'shape-section'; section: string; requiredKeys: readonly string[] }>
  /** 顶层键不对：缺了哪些、多了哪些，分开说。 */
  | Readonly<{ kind: 'shape-top-level'; missing: readonly string[]; extra: readonly string[] }>
  /** 规则码或形态码：原样给出，不编成因、不当成段落名。 */
  | Readonly<{ kind: 'code'; code: string }>
  /** 旧版本没记下 detail：说「没有记录」，不说「没有原因」。 */
  | Readonly<{ kind: 'not-recorded' }>
  /**
   * 盘口五问里某一问没成：`dialogue-<哪一问>:<什么原因>`。
   *
   * 2026-12-06 19:2x 真机：这条 detail 原样上屏成「dialogue-previous:timeout」，而粗码说成
   * 「模型输出格式不符合要求」。两个问题一起改：这里解析成「哪一问 + 什么原因」，
   * 界面按这两段取人话拼一句。
   */
  | Readonly<{ kind: 'dialogue'; question: string; reason: string; /** 命中的那个值（如没核到出处的数字）。 */ value?: string }>

function isShapeSection(value: string): value is AnalysisOutputShapeSection {
  return Object.prototype.hasOwnProperty.call(analysisOutputShapeSections, value)
}

/**
 * 把运行行上的 `failure_detail_code` 读成一条可解释的形状。
 *
 * 三种形状码是写入侧自己的约定（`analysisOutputValidator`）：`shape:top-level:<missing-x,extra-y>`、
 * `shape:<section>`、以及没有段落的那几个（`shape:not-an-object` / `shape:too-large`）。
 */
export function analysisFailureReasonOf(detail: string | null | undefined): AnalysisFailureReason {
  if (typeof detail !== 'string' || detail.trim().length === 0) return { kind: 'not-recorded' }
  const value = detail.trim()
  // `dialogue-<哪一问>:<什么原因>[:<命中的值>]`：值里可以再有冒号（正文片段），只按前两个切。
  const dialogue = /^dialogue-([a-z][a-z-]*):([^:]+)(?::(.*))?$/u.exec(value)
  if (dialogue !== null) {
    const hit = dialogue[3]
    return {
      kind: 'dialogue', question: dialogue[1]!, reason: dialogue[2]!,
      ...(hit === undefined || hit.trim() === '' ? {} : { value: hit.trim() })
    }
  }
  if (value.startsWith('shape:top-level:')) {
    const details = value.slice('shape:top-level:'.length).split(',').filter(part => part.length > 0)
    const missing = details.filter(part => part.startsWith('missing-')).map(part => part.slice('missing-'.length))
    const extra = details.filter(part => part.startsWith('extra-')).map(part => part.slice('extra-'.length))
    // 写入侧在解析不出细节时写 `unknown`：那是「不知道哪几个键」，不是缺一个叫 unknown 的键。
    if (missing.length === 0 && extra.length === 0) return { kind: 'code', code: value }
    return { kind: 'shape-top-level', missing, extra }
  }
  if (value.startsWith('shape:')) {
    const section = value.slice('shape:'.length)
    if (isShapeSection(section)) {
      return { kind: 'shape-section', section, requiredKeys: analysisOutputShapeSections[section] }
    }
  }
  // 明细字段只认**已登记的码**：`shape:*` 与规则码。别的值一律不原样上屏——
  // 2026-12-06 真机：一个 ISO 时刻被写进 detail，界面就把它当句子显示成
  // 「失败原因：2026-12-06T00:00:00.000Z」。历史行不改写，但显示侧兜住。
  if (value.startsWith('shape:')) return { kind: 'code', code: value }
  if ((Object.values(analysisValidationRules) as readonly string[]).includes(value)) return { kind: 'code', code: value }
  if ((analysisFailureDetailCodes as readonly string[]).includes(value)) return { kind: 'code', code: value }
  // 有些 detail 直接写的是另一个失败码（如 `trigger-ledger-unreadable`）：它也在文案表里有句子。
  if ((Object.values(MARKET_ANALYSIS_ERROR_CODES) as readonly string[]).includes(value)) return { kind: 'code', code: value }
  // 读取侧自己的具名原因（如 `trigger-ledger-unreadable`）：符号词，不是时刻、也不是内部 id。
  const isSymbolCode = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/u.test(value)
    && !/^(?:mi|run|session|snapshot|job)-/u.test(value)
    && !/\d{4}-\d{2}-\d{2}T/u.test(value)
  if (isSymbolCode && value.includes('-') && !/\d{4}-\d{2}-\d{2}/u.test(value)) return { kind: 'code', code: value }
  return { kind: 'code', code: 'analysis-missing-evidence' }
}

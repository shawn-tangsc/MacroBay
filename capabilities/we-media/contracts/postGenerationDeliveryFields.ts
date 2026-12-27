/**
 * 每一棒交付要留的结构化字段（用户 2026-12-14：「生成的所有要留痕的字段呢」）。
 *
 * 判据只有这一处：`submit_delivery` 按这张表收 `fields`（键名固定、缺的写 null、多余的丢掉），
 * 记录侧按这张表回读。别在工具、业务、界面各写一份键名。
 *
 * 三候选与正文**不拆结构**（三条原文、整篇原文就是凭据）。
 */
import {
  MATERIAL_SHEET_NAMES,
  OUTLINE_NAMES,
  initialVerdictOf,
  materialSheetOf,
  outlineOf,
  parseReviewOf,
  prepRecordOf,
  recheckVerdictOf,
  refusalReasonOf,
  reviewRecordOf,
  type PrepItemName
} from './postGenerationItems'
import { deliveredTitleOf, postBodyOfStep, postTitleOf, receiptOf } from './postGenerationPost'
import { normalizeBrief } from './postGenerationBrief'
import { normalizeSourcePack } from './postSourcePack'

/** 嵌套字段的固定子键：同样「键全在、缺为 null」，不许只交一半。 */
const NESTED_KEYS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  prep: Object.freeze(['素材', '问题', '受众与标的', '传导', '关键读数', '论证', '简报', '逻辑大纲', '钱怎么办', '身份', '心情', '体裁', '痛点', '痒点', '爽点']),
  materialSheet: MATERIAL_SHEET_NAMES,
  outline: OUTLINE_NAMES
})

/** 把嵌套对象补成「键全在、缺为 null」；不是对象就整体 null（不猜）。 */
function nestedOf(key: string, value: unknown): unknown {
  if (key === 'sourcePack') return normalizeSourcePack(value)
  if (key === 'brief') return normalizeBrief(value)
  const keys = NESTED_KEYS[key]
  if (keys === undefined) return value ?? null
  if (typeof value !== 'object' || value === null) return value === undefined ? null : value
  const source = value as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const name of keys) out[name] = source[name] ?? null
  return Object.freeze(out)
}

/** 步骤名 → 该步结构化字段的键（顺序固定；不在表里的步骤不结构化了）。 */
export const DELIVERY_FIELD_KEYS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // §9.60.2 三棒与旧 8 棒第 0 步同名「初判」：A/B 期间取两套键的并集（缺键 null）；
  // 旧 8 新单只读 verdict/reason/aspects/form，三棒只读 brief/sourcePack。
  初判: Object.freeze(['verdict', 'reason', 'aspects', 'form', 'brief', 'sourcePack']),
  素材单: Object.freeze(['materialSheet', 'sourcePack']),
  三候选: Object.freeze([]),
  选观点: Object.freeze(['pickedIndex', 'pickedReason']),
  开工卡: Object.freeze(['prep']),
  逻辑大纲: Object.freeze(['outline']),
  审卡与大纲: Object.freeze(['verdict', 'reason', 'round']),
  正文: Object.freeze(['正文', '回执', 'title']),
  审正文: Object.freeze(['verdict', 'reason', 'round']),
  标题: Object.freeze(['title']),
  审标题: Object.freeze(['verdict', 'reason', 'round', 'title']),
  终审: Object.freeze(['verdict', 'reason', 'round', 'title'])
})

/**
 * 按表归一 `fields`：只留这张表里的键、缺的写 null、别的键丢掉（不许塞私货进记录）。
 * 这一步没有可结构化字段（三候选／正文）→ undefined，记录里不出现空的 fields。
 */
export function normalizeDeliveryFields(
  step: string,
  raw: unknown
): Readonly<Record<string, unknown>> | undefined {
  const keys = DELIVERY_FIELD_KEYS[step]
  if (keys === undefined || keys.length === 0) return undefined
  const source = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  const out: Record<string, unknown> = {}
  for (const key of keys) out[key] = nestedOf(key, source[key])
  return Object.freeze(out)
}

/**
 * 没走显式提交（过渡期回落按标记认的那一棒）也要能读到结构化字段：
 * 用与记录侧同一套解析器从原文取，取不到就是 null（不许从散文里猜）。
 */
export function parsedDeliveryFieldsOf(step: string, data: string): Readonly<Record<string, unknown>> | undefined {
  const keys = DELIVERY_FIELD_KEYS[step]
  if (keys === undefined || keys.length === 0) return undefined
  const out: Record<string, unknown> = {}
  for (const key of keys) out[key] = null
  if (step === '初判') {
    const verdict = initialVerdictOf(data)
    out.verdict = verdict === 'ok' ? '能' : verdict === 'refused' ? '不能' : null
    out.reason = verdict === 'refused' ? refusalReasonOf(data) : null
    out.form = verdict === 'ok' ? 'opinion-comment' : null
    // 三棒 brief/sourcePack 只认显式提交；自由文本不猜四样（保持初始化时的 null）。
  } else if (step === '素材单') {
    out.materialSheet = materialSheetOf(data)
    out.sourcePack = null
  } else if (step === '选观点') {
    out.pickedIndex = /第\s*(\d+)\s*条/u.exec(data)?.[1] ?? null
  } else if (step === '开工卡') {
    out.prep = prepRecordOf(data) as Readonly<Record<PrepItemName, string | null>>
  } else if (step === '逻辑大纲') {
    out.outline = outlineOf(data)
  } else if (step === '审卡与大纲') {
    const record = reviewRecordOf('card', data)
    out.verdict = record.verdict
    out.reason = record.reason
  } else if (step === '审正文' || step === '审标题' || step === '终审') {
    const parsed = parseReviewOf(data)
    out.verdict = parsed.verdict ?? null
    out.reason = parsed.reason ?? null
    out.round = parsed.rounds ?? null
    // 审标题的成品标题只认**显式提交**（技能要求把最终要发的标题写进 fields.title）；
    // 原文里认不出来就是 null，不拿候选/正文反推。
    if (step === '审标题' || step === '终审') out.title = null
  } else if (step === '正文') {
    // 2026-12-14：正文拆成结构化字段（交付物与交付话术分开）；这里按同一套结构标记回读，
    // 取不到就 null——不拿「已交：」「改动说明：」这些附注凑。
    const body = postBodyOfStep(data)
    out.正文 = body.trim() === '' ? null : body
    out.回执 = receiptOf(data)
    // 新 8 棒标题随正文同次交（§9.47.1）：按同一 `【标题】` 成品行回读；不认评语/标题：泛行。
    out.title = deliveredTitleOf(data) ?? null
  } else if (step === '标题') {
    out.title = deliveredTitleOf(data) ?? null
  }
  void recheckVerdictOf
  return Object.freeze(out)
}

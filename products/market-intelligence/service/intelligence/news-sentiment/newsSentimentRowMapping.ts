import type {
  NewsDocumentRecord,
  NewsSentimentDeepRead,
  NewsSentimentEntity,
  NewsSentimentRecord,
  NewsSentimentSymbol
} from '../schema/newsSentiment'
import { eventKindOf } from '../schema/newsSentiment'

/**
 * 存储行 → 领域记录。
 *
 * 从 `newsSentimentStore.ts` 拆出来的理由不是行数，是职责：那一份负责写侧（建表、迁移、CRUD、
 * 写入前校验），这里只负责读侧的形状转换。混在一起时，`toSentiment` 迟早会被塞进业务判断，
 * 而那些判断该在评分与读取的调用方。
 *
 * 一条规矩：**只搬列名，不猜语义**。列缺失就按字段缺省处理（可选字段不出现），坏 JSON 退回
 * 空集——不让坏数据变成事实，也不替调用方决定「这一行算不算数」。
 */
export function toDocument(row: Record<string, unknown>): NewsDocumentRecord {
  return {
    itemId: String(row.item_id),
    sourceId: String(row.source_id),
    url: String(row.url),
    fetchedAt: String(row.fetched_at),
    ...(row.title_text == null ? {} : { titleText: String(row.title_text) }),
    ...(row.body_text == null ? {} : { bodyText: String(row.body_text) }),
    bodyChars: Number(row.body_chars),
    state: String(row.state) as NewsDocumentRecord['state'],
    ...(row.failure_code == null ? {} : { failureCode: String(row.failure_code) }),
    ...(row.body_source == null ? {} : { bodySource: String(row.body_source) as NewsDocumentRecord['bodySource'] }),
    ...(row.body_attempts == null ? {} : { bodyAttempts: Number(row.body_attempts) }),
    ...(row.extract_path == null ? {} : { extractPath: String(row.extract_path) as NewsDocumentRecord['extractPath'] })
  }
}

export function toSentiment(row: Record<string, unknown>): NewsSentimentRecord {
  return {
    itemId: String(row.item_id),
    sourceId: String(row.source_id),
    publishedAt: String(row.published_at),
    scoredAt: String(row.scored_at),
    polarity: String(row.polarity) as NewsSentimentRecord['polarity'],
    // strength 2026-12-13 起停写：NULL 就是缺席，不许 Number(null)=0 冒充「强度 0」。
    ...(row.strength == null ? {} : { strength: Number(row.strength) }),
    // 置信可缺席（四问链路不问它）：老列是 not null，`confidence_missing` 记住「不可得」，
    // 读侧交回缺席——下游「缺席就不显示」，不补 50/0 的默认值。
    ...(Number(row.confidence_missing) === 1 ? {} : { confidence: Number(row.confidence) }),
    symbols: parseJsonArray(row.symbols_json) as NewsSentimentSymbol[],
    reasonCode: String(row.reason_code),
    ...(row.evidence_quote == null ? {} : { evidenceQuote: String(row.evidence_quote) }),
    engine: String(row.engine) as NewsSentimentRecord['engine'],
    ...(row.model_ref == null ? {} : { modelRef: String(row.model_ref) }),
    ...(row.prompt_version == null ? {} : { promptVersion: String(row.prompt_version) }),
    ...(row.rule_id == null ? {} : { ruleId: String(row.rule_id) }),
    caveats: parseJsonArray(row.caveats_json) as string[],
    ...(row.entities_json == null ? {} : { entities: parseEntities(row.entities_json) }),
    ...(row.story_key == null ? {} : { storyKey: String(row.story_key) }),
    ...(row.why_text == null ? {} : { why: String(row.why_text) }),
    // 旧行没有这一列（迁移前写的）：读作「没记录」，由 `eventKindOf` 在归并处当 `other`。
    ...(row.event_kind == null ? {} : { eventKind: eventKindOf(row.event_kind) }),
    // v5 之前写的行没有这两列：读作「没记录」，不编造空标题。
    ...(row.title == null ? {} : { title: String(row.title) }),
    ...(row.source_trust == null ? {} : { sourceTrust: String(row.source_trust) }),
    // v6 的中文标题：旧行 NULL＝没有译文，读侧回落原文，不编造空串。
    ...(row.title_zh == null ? {} : { titleZh: String(row.title_zh) }),
    // v7（四问链路）：语言快照、判定理由与各自结局；旧行 NULL＝没记录，不编。
    ...(row.scored_language == null
      ? {}
      : { scoredLanguage: String(row.scored_language) as NewsSentimentRecord['scoredLanguage'] }),
    ...(row.reason_text == null ? {} : { reasonText: String(row.reason_text) }),
    ...(row.reason_state == null
      ? {}
      : { reasonState: String(row.reason_state) as NewsSentimentRecord['reasonState'] }),
    ...(row.title_translation_state == null
      ? {}
      : { titleTranslationState: String(row.title_translation_state) as NewsSentimentRecord['titleTranslationState'] }),
    // v9 的受众标签（开放文本）：旧行 NULL＝没有标签，读侧不编。
    ...(row.audience_tag == null ? {} : { audienceTag: String(row.audience_tag) }),
    // v10 的受众原话：旧行 NULL＝原文没留存（只存过短版），读侧不拿短版冒充。
    ...(row.audience_raw == null ? {} : { audienceRaw: String(row.audience_raw) }),

    // 深读闸（v11）：两列都可以缺席。`没记录`（NULL）不等于 `unanswered`（问了没答出）。
    ...(row.deep_read == null ? {} : { deepRead: String(row.deep_read) as NewsSentimentDeepRead }),
    ...(row.deep_read_reason == null ? {} : { deepReadReason: String(row.deep_read_reason) }),
    ...(row.strength_reason == null ? {} : { strengthReason: String(row.strength_reason) }),
    // v8 的事实段：旧行 NULL＝没有事实段（下游回退读原文），不编。
    ...(row.fact_text == null ? {} : { factText: String(row.fact_text) }),
    ...(row.fact_quotes_json == null
      ? {}
      : { factQuotes: parseJsonArray(row.fact_quotes_json).filter((entry): entry is string => typeof entry === 'string') }),
    ...(row.fact_quotes_unverified_json == null
      ? {}
      : { factQuotesUnverified: parseJsonArray(row.fact_quotes_unverified_json).filter((entry): entry is string => typeof entry === 'string') }),
    // v10 的未核名字：NULL＝旧行没记录；空数组＝核过、名字都在正文里（两种不许合并）。
    ...(row.fact_names_unverified_json == null
      ? {}
      : { factNamesUnverified: parseJsonArray(row.fact_names_unverified_json).filter((entry): entry is string => typeof entry === 'string') }),
    ...(row.fact_state == null ? {} : { factState: String(row.fact_state) as NewsSentimentRecord['factState'] }),
    // v16 的 scoring_json：只认三个合法字段；NULL/坏 JSON/空对象都当缺席，不回落 strength。
    ...impactGradeOfJson(row.scoring_json)
  }
}

/** 写入：三个字段各存各的；一个都没有就写 NULL（不写空对象）。 */
export function scoringJsonOf(record: NewsSentimentRecord): string | null {
  const grade = record.impactGrade
  if (grade === undefined) return null
  const out: Record<string, unknown> = {}
  // 清单四项（各 0–3）：一行一个整数，缺项就不写这一键（不写 0 冒充「最小」）。
  for (const key of ['s1', 's2', 's3', 's4', 's5'] as const) {
    if (grade[key] !== undefined) out[key] = grade[key]
  }
  if (grade.score !== undefined) out.score = grade.score
  // 每项依据：原样写，空串不写（空串读起来像「写了但没内容」）。
  for (const key of ['s1Reason', 's2Reason', 's3Reason', 's4Reason', 's5Reason'] as const) {
    const value = grade[key]
    if (typeof value === 'string' && value.trim().length > 0) out[key] = value
  }
  if (grade.magnitude !== undefined) out.magnitude = grade.magnitude
  if (grade.systemic !== undefined) out.systemic = grade.systemic
  if (grade.sensitivity !== undefined) out.sensitivity = grade.sensitivity
  return Object.keys(out).length === 0 ? null : JSON.stringify(out)
}

/** 读回：越界或形状不对的字段当没记录，不猜、不 clamp。 */
function impactGradeOfJson(value: unknown): Pick<NewsSentimentRecord, 'impactGrade'> {
  if (value == null) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(String(value))
  } catch {
    return {}
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const raw = parsed as Record<string, unknown>
  const item = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 3 ? value : undefined
  const s1 = item(raw.s1)
  const s2 = item(raw.s2)
  const s3 = item(raw.s3)
  const s4 = item(raw.s4)
  const s5 = item(raw.s5)
  const score = typeof raw.score === 'number' && Number.isInteger(raw.score) && raw.score >= 0 && raw.score <= 39
    ? raw.score
    : undefined
  const magnitude =
    typeof raw.magnitude === 'number' && Number.isInteger(raw.magnitude) && raw.magnitude >= 1 && raw.magnitude <= 10
      ? raw.magnitude
      : undefined
  const reasonOf = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim().length > 0 ? value : undefined
  const s1Reason = reasonOf(raw.s1Reason)
  const s2Reason = reasonOf(raw.s2Reason)
  const s3Reason = reasonOf(raw.s3Reason)
  const s4Reason = reasonOf(raw.s4Reason)
  const s5Reason = reasonOf(raw.s5Reason)
  const systemic = typeof raw.systemic === 'boolean' ? raw.systemic : undefined
  const sensitivity =
    raw.sensitivity === 'high' || raw.sensitivity === 'medium' || raw.sensitivity === 'low' ? raw.sensitivity : undefined
  if (
    s1 === undefined && s2 === undefined && s3 === undefined && s4 === undefined &&
    s5 === undefined && score === undefined && magnitude === undefined &&
    systemic === undefined && sensitivity === undefined &&
    s1Reason === undefined && s2Reason === undefined && s3Reason === undefined && s4Reason === undefined &&
    s5Reason === undefined
  ) return {}
  return {
    impactGrade: {
      ...(s1 === undefined ? {} : { s1 }),
      ...(s2 === undefined ? {} : { s2 }),
      ...(s3 === undefined ? {} : { s3 }),
      ...(s4 === undefined ? {} : { s4 }),
      ...(s5 === undefined ? {} : { s5 }),
      ...(score === undefined ? {} : { score }),
      ...(s1Reason === undefined ? {} : { s1Reason }),
      ...(s2Reason === undefined ? {} : { s2Reason }),
      ...(s3Reason === undefined ? {} : { s3Reason }),
      ...(s4Reason === undefined ? {} : { s4Reason }),
      ...(s5Reason === undefined ? {} : { s5Reason }),
      ...(magnitude === undefined ? {} : { magnitude }),
      ...(systemic === undefined ? {} : { systemic }),
      ...(sensitivity === undefined ? {} : { sensitivity })
    }
  }
}

/** 存进去的是规范化后的实体集；读回来的形状不认识就退回空集，绝不让坏数据变成归并依据。 */
function parseEntities(value: unknown): NewsSentimentEntity[] {
  const parsed = parseJsonArray(value)
  const entities: NewsSentimentEntity[] = []
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    if (typeof record.name !== 'string' || typeof record.kind !== 'string') continue
    if (!['person', 'org', 'bill', 'asset', 'event'].includes(record.kind)) continue
    entities.push({ name: record.name, kind: record.kind as NewsSentimentEntity['kind'] })
  }
  return entities
}

function parseJsonArray(value: unknown): unknown[] {
  try {
    const parsed = JSON.parse(String(value))
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}
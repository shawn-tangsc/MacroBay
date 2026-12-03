import type {
  NewsBodyTranslationRecord,
  NewsDocumentRecord,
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
    ...(row.failure_code == null ? {} : { failureCode: String(row.failure_code) })
  }
}

export function toBodyTranslation(row: Record<string, unknown>): NewsBodyTranslationRecord {
  return {
    itemId: String(row.item_id),
    bodyHash: String(row.body_hash),
    targetLocale: String(row.target_locale),
    state: String(row.state) as NewsBodyTranslationRecord['state'],
    ...(row.title_text == null ? {} : { titleText: String(row.title_text) }),
    ...(row.body_text == null ? {} : { bodyText: String(row.body_text) }),
    ...(row.provider_id == null ? {} : { providerId: String(row.provider_id) }),
    ...(row.model_id == null ? {} : { modelId: String(row.model_id) }),
    ...(row.error_code == null ? {} : { errorCode: String(row.error_code) }),
    translatedAt: String(row.translated_at)
  }
}

export function toSentiment(row: Record<string, unknown>): NewsSentimentRecord {
  return {
    itemId: String(row.item_id),
    sourceId: String(row.source_id),
    publishedAt: String(row.published_at),
    scoredAt: String(row.scored_at),
    polarity: String(row.polarity) as NewsSentimentRecord['polarity'],
    strength: Number(row.strength),
    confidence: Number(row.confidence),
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
    ...(row.source_trust == null ? {} : { sourceTrust: String(row.source_trust) })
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
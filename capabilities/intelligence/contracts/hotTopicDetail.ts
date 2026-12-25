import { NEWS_SENTIMENT_EVENT_KINDS, type NewsSentimentEventKind } from '../schema/newsSentiment'
import type { SquareHotTopicsClassifyItem } from '../square-hot-topics/squareHotTopicsPrompts'

/**
 * 热点分类/解读合并对象（#88 §3）：一次结构化输出包含 6 个分类字段 + 3 段解读。
 * 只查结构/类型/闭集/阈值；不做内容、措辞、词表、字数门禁。
 * marketInfo 永远来自阶段一单独调用，不在该对象内。
 */
export type HotTopicDetailObject = Readonly<{
  classification: Readonly<{
    coinOrSector?: string
    eventKind?: string
    importance?: number
    why?: string
    audience?: string
    marketImpact?: boolean
  }>
  interpretation?: Readonly<{
    what?: string
    whyHot?: string
    whenCold?: string
  }>
}>

export type HotTopicDetailMissingField = 'event-kind' | 'importance' | 'why' | 'audience' | 'market-impact'

export type HotTopicDetailClassification = Readonly<{
  coin?: string
  sector?: string
  eventKind?: NewsSentimentEventKind
  importance?: number
  why?: string
  audience?: string
  marketImpact?: boolean
  missing: readonly HotTopicDetailMissingField[]
  reasonCode?: string
}>

export type HotTopicDetailInterpretation = Readonly<{
  what?: string
  whyHot?: string
  whenCold?: string
}>

export type HotTopicDetailRead =
  | Readonly<{
    state: 'ok'
    classification: HotTopicDetailClassification
    interpretation: HotTopicDetailInterpretation
    missing: readonly HotTopicDetailMissingField[]
    reasonCode?: string
  }>
  | Readonly<{
    state: 'defect'
    defects: readonly string[]
    /** 仅「分类结构合法、只是 importance>=3 缺必需解读」时保留合法分类，供修复失败兜底。 */
    salvage?: Readonly<{
      classification: HotTopicDetailClassification
      interpretation: HotTopicDetailInterpretation
      missing: readonly HotTopicDetailMissingField[]
      reasonCode?: string
    }>
  }>

function hasMeaningfulValue(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim() !== ''
  return true
}

function parseObjectText(rawText: string): Readonly<{ ok: true; value: Record<string, unknown> }> | Readonly<{ ok: false; defect: string }> {
  if (typeof rawText !== 'string' || rawText.trim() === '') return { ok: false, defect: 'json-invalid' }
  let text = rawText.replace(/<\|[^>]*\|>/g, '').trim()
  const fenced = /^```(?:\w+)?\n?([\s\S]*?)```$/u.exec(text)
  if (fenced !== null) text = (fenced[1] ?? '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, defect: 'json-invalid' }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, defect: 'json-not-object' }
  }
  return { ok: true, value: parsed as Record<string, unknown> }
}

function cleanString(value: string, maxChars: number): string | undefined {
  const cleaned = value
    .replace(/^["“”'‘’]+|["“”'‘’]+$/gu, '')
    .trim()
  if (cleaned === '') return undefined
  return cleaned.slice(0, maxChars)
}

/**
 * 解析一次合并对象。返回结构缺陷（可一次修复）或可落库的分类/解读。
 * 任何硬缺陷都不会被内容门禁触发；裁断仅沿用既有存储/展示上限。
 */
export function parseHotTopicDetail(rawText: string, threshold = 3): HotTopicDetailRead {
  const parsed = parseObjectText(rawText)
  if (!parsed.ok) return { state: 'defect', defects: [parsed.defect] }
  const root = parsed.value
  const defects: string[] = []
  const rawClassification = root.classification
  if (rawClassification === undefined || rawClassification === null) {
    defects.push('classification-not-object')
    return { state: 'defect', defects }
  }
  if (typeof rawClassification !== 'object' || Array.isArray(rawClassification)) {
    return { state: 'defect', defects: ['classification-not-object'] }
  }
  const raw = rawClassification as Record<string, unknown>

  let coin: string | undefined
  let sector: string | undefined
  let coinOrSectorAnswered = false
  if (Object.prototype.hasOwnProperty.call(raw, 'coinOrSector') && typeof raw.coinOrSector === 'string') {
    coinOrSectorAnswered = true
    const rawCoin = raw.coinOrSector.trim().split('\n')[0]?.trim() ?? ''
    if (rawCoin !== '' && !/^(无|none|null|n\/a)$/i.test(rawCoin)) {
      const value = rawCoin.slice(0, 20)
      if (/^(btc|eth|bitcoin|ethereum)$/i.test(value)) coin = value
      else sector = value
    }
  } else if (hasMeaningfulValue(raw.coinOrSector)) {
    if (typeof raw.coinOrSector !== 'string') defects.push('coinOrSector-not-string')
  }

  let eventKind: NewsSentimentEventKind | undefined
  if (hasMeaningfulValue(raw.eventKind)) {
    if (typeof raw.eventKind !== 'string') defects.push('eventKind-not-string')
    else {
      const normalized = raw.eventKind.trim().toLowerCase()
      if ((NEWS_SENTIMENT_EVENT_KINDS as readonly string[]).includes(normalized)) {
        eventKind = normalized as NewsSentimentEventKind
      }
    }
  }

  let importance: number | undefined
  if (hasMeaningfulValue(raw.importance)) {
    if (typeof raw.importance !== 'number' || !Number.isInteger(raw.importance) || raw.importance < 1 || raw.importance > 5) {
      defects.push('importance-not-1-5-integer')
    } else {
      importance = raw.importance
    }
  }

  let why: string | undefined
  if (hasMeaningfulValue(raw.why)) {
    if (typeof raw.why !== 'string') defects.push('why-not-string')
    else why = cleanString(raw.why, 40)
  }

  let audience: string | undefined
  if (hasMeaningfulValue(raw.audience)) {
    if (typeof raw.audience !== 'string') defects.push('audience-not-string')
    else audience = cleanString(raw.audience, 12)
  }

  let marketImpact: boolean | undefined
  if (hasMeaningfulValue(raw.marketImpact)) {
    if (typeof raw.marketImpact !== 'boolean') defects.push('marketImpact-not-boolean')
    else marketImpact = raw.marketImpact
  }

  const hasAnyClassification = coinOrSectorAnswered || coin !== undefined || sector !== undefined || eventKind !== undefined
    || importance !== undefined || why !== undefined || audience !== undefined || marketImpact !== undefined
  if (!hasAnyClassification) defects.push('no-classification-fields')

  const missing: HotTopicDetailMissingField[] = []
  if (eventKind === undefined) missing.push('event-kind')
  if (importance === undefined) missing.push('importance')
  if (why === undefined) missing.push('why')
  if (audience === undefined) missing.push('audience')
  if (marketImpact === undefined) missing.push('market-impact')
  const reasonCode = missing.length === 0 ? undefined : `classify-missing:${missing.join(',')}`
  const classification: HotTopicDetailClassification = Object.freeze({
    ...(coin === undefined ? {} : { coin }),
    ...(sector === undefined ? {} : { sector }),
    ...(eventKind === undefined ? {} : { eventKind }),
    ...(importance === undefined ? {} : { importance }),
    ...(why === undefined ? {} : { why }),
    ...(audience === undefined ? {} : { audience }),
    ...(marketImpact === undefined ? {} : { marketImpact }),
    missing,
    ...(reasonCode === undefined ? {} : { reasonCode })
  })

  let interpretation: HotTopicDetailInterpretation = Object.freeze({})
  const high = importance !== undefined && importance >= threshold
  if (high && defects.length === 0) {
    const rawInterpretation = root.interpretation
    if (rawInterpretation === undefined || rawInterpretation === null) {
      defects.push('interpretation-missing')
    } else if (typeof rawInterpretation !== 'object' || Array.isArray(rawInterpretation)) {
      defects.push('interpretation-not-object')
    } else {
      const interp = rawInterpretation as Record<string, unknown>
      const parsedInterpretation: { what?: string; whyHot?: string; whenCold?: string } = {}
      let interpTypeDefect = false
      for (const key of ['what', 'whyHot', 'whenCold'] as const) {
        const value = interp[key]
        if (!hasMeaningfulValue(value)) continue
        if (typeof value !== 'string') {
          defects.push(`interpretation.${key}-not-string`)
          interpTypeDefect = true
          continue
        }
        const max = key === 'what' ? 80 : key === 'whyHot' ? 100 : 60
        const cleaned = value.trim().slice(0, max)
        if (cleaned !== '') parsedInterpretation[key] = cleaned
      }
      if (!interpTypeDefect) {
        if (Object.keys(parsedInterpretation).length === 0) defects.push('interpretation-missing')
        interpretation = Object.freeze(parsedInterpretation)
      }
    }
  }

  if (defects.length > 0) {
    const onlyInterpretationMissing = defects.length === 1 && defects[0] === 'interpretation-missing'
    return {
      state: 'defect',
      defects,
      ...(onlyInterpretationMissing
        ? { salvage: { classification, interpretation: Object.freeze({}), missing, ...(reasonCode === undefined ? {} : { reasonCode }) } }
        : {})
    }
  }
  return {
    state: 'ok',
    classification,
    interpretation,
    missing,
    ...(reasonCode === undefined ? {} : { reasonCode })
  }
}

export function hotTopicDetailInterpretationOf(detail: Readonly<{ interpretation: HotTopicDetailInterpretation }>): readonly string[] {
  const paragraphs: string[] = []
  for (const key of ['what', 'whyHot', 'whenCold'] as const) {
    const value = detail.interpretation[key]
    if (value !== undefined && value.trim() !== '') paragraphs.push(value)
  }
  return paragraphs
}

export function hotTopicDetailToClassifyItem(
  detail: Readonly<{ classification: HotTopicDetailClassification }>,
  slug: string,
  marketInfo: boolean
): SquareHotTopicsClassifyItem {
  const classification = detail.classification
  return {
    slug,
    ...(classification.coin === undefined ? {} : { coin: classification.coin }),
    ...(classification.sector === undefined ? {} : { sector: classification.sector }),
    ...(classification.eventKind === undefined ? {} : { eventKind: classification.eventKind }),
    ...(classification.importance === undefined ? {} : { importance: classification.importance }),
    ...(classification.why === undefined ? {} : { why: classification.why }),
    ...(classification.audience === undefined ? {} : { audience: classification.audience }),
    ...(classification.marketImpact === undefined ? {} : { marketImpact: classification.marketImpact }),
    marketInfo,
    missing: classification.missing as SquareHotTopicsClassifyItem['missing']
  }
}

export function hotTopicDetailFailureCode(defects: readonly string[]): string {
  if (defects.length === 1 && defects[0] === 'no-classification-fields') return 'classify-failed:no-output'
  return 'classify-failed:shape-invalid'
}

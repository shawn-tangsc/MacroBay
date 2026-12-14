import { newsMaterialFieldOf } from '../../../contracts/newsMaterialFields'
import { newsEventKindLabelOf } from '../../../contracts/newsEventKindLabels'
import type { NewsMaterials } from './newsMaterialStore'
import { deservesPush, entersList, isDeepReviewCandidate, type NewsMagnitude } from '../news-sentiment/newsSentimentMagnitude'

/**
 * 「评分组成」：素材表里评分侧那些字段 + 三档闸门判定（用户 2026-12-13 定）。
 *
 * 三条口径：
 * 1. **只显示解析值**（素材表一行一个字段），不再显示模型原话；
 * 2. `title`（英文原题）与 `reason_text`（含方向词）**不上屏**——直接不进行，不是截断；
 * 3. 三档只用 `NEWS_GATE_THRESHOLDS` 那三个判据算，本文件不写 3/7/9；每档带「当时的量级值」。
 */
export type NewsScoringComposition = Readonly<{
  rows: readonly Readonly<{ field: string; label: string; value: string; parsed?: string }>[]
  gates: readonly Readonly<{ tier: 'list' | 'push' | 'deepReview'; met: boolean; magnitude?: number }>[]
  failed?: readonly Readonly<{ field: string; code: string }>[]
}>

/** 显示顺序 + 中文人话名来自共享闭集；`title` 与 `reason_text` 按口径不上屏。 */
const ROW_FIELDS = [
  'title_zh', 'fact_text', 'fact_quote', 'event_kind', 'entity', 'magnitude',
  'systemic', 'sensitivity', 'audience', 'deep_read', 'deep_read_reason'
] as const

const SCORING_FIELDS = new Set<string>([
  'title', 'title_zh', 'fact_text', 'fact_quote', 'event_kind', 'entity', 'magnitude',
  'systemic', 'sensitivity', 'audience', 'deep_read', 'deep_read_reason', 'reason_text'
])

const SENSITIVITY_LABELS = {
  'zh-CN': { high: '高', medium: '中', low: '低' },
  'en-US': { high: 'High', medium: 'Medium', low: 'Low' }
} as const

function textValueOf(
  field: string,
  materials: NewsMaterials,
  language: 'zh-CN' | 'en-US'
): string | undefined {
  if (field === 'event_kind') return newsEventKindLabelOf(materials.text.event_kind, language)
  if (field === 'sensitivity') {
    const value = materials.sensitivity
    return value === undefined ? undefined : SENSITIVITY_LABELS[language][value]
  }
  if (field === 'magnitude') {
    const value = materials.numbers.magnitude
    return value === undefined ? undefined : String(value)
  }
  if (field === 'systemic' || field === 'deep_read') {
    const value = materials.booleans[field]
    if (value === undefined) return undefined
    return language === 'en-US' ? (value ? 'Yes' : 'No') : value ? '是' : '否'
  }
  const single = materials.text[field]
  if (single !== undefined) return single
  const many = materials.lists[field]
  if (many === undefined || many.length === 0) return undefined
  return many.join(language === 'en-US' ? ', ' : '、')
}

export function newsScoringCompositionOf(
  materials: NewsMaterials | undefined,
  language: 'zh-CN' | 'en-US' = 'zh-CN'
): NewsScoringComposition | undefined {
  if (materials === undefined) return undefined
  const rows = ROW_FIELDS.flatMap(field => {
    const value = textValueOf(field, materials, language)
    if (value === undefined) return []
    const label = newsMaterialFieldOf(field)?.label ?? field
    return [{ field, label, value }]
  })
  const failed = materials.failed.filter(entry => SCORING_FIELDS.has(entry.field))
  // 评分侧一条素材都没有（素材表里只有判读行 / 存量行）：整块不画。
  if (rows.length === 0 && failed.length === 0) return undefined

  const magnitude = materials.numbers.magnitude
  // 闸门单位是清单总分（2026-12-15）；四项也带上，详情页才能逐项解释这个分。
  const score = materials.numbers.magnitude_score
  const grade: NewsMagnitude = {
    ...(materials.numbers.magnitude_s1 === undefined ? {} : { s1: materials.numbers.magnitude_s1 }),
    ...(materials.numbers.magnitude_s2 === undefined ? {} : { s2: materials.numbers.magnitude_s2 }),
    ...(materials.numbers.magnitude_s3 === undefined ? {} : { s3: materials.numbers.magnitude_s3 }),
    ...(materials.numbers.magnitude_s4 === undefined ? {} : { s4: materials.numbers.magnitude_s4 }),
    ...(materials.numbers.magnitude_s5 === undefined ? {} : { s5: materials.numbers.magnitude_s5 }),
    ...(score === undefined ? {} : { score }),
    ...(magnitude === undefined ? {} : { magnitude }),
    ...(materials.sensitivity === undefined ? {} : { sensitivity: materials.sensitivity })
  }
  return {
    rows,
    gates: [
      { tier: 'list', met: entersList(grade), ...(magnitude === undefined ? {} : { magnitude }) },
      { tier: 'push', met: deservesPush(grade), ...(magnitude === undefined ? {} : { magnitude }) },
      { tier: 'deepReview', met: isDeepReviewCandidate(grade), ...(magnitude === undefined ? {} : { magnitude }) }
    ],
    ...(failed.length === 0 ? {} : { failed })
  }
}

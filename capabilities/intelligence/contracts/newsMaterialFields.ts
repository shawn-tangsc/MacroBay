/**
 * 「一条新闻拆出来的素材」的**字段闭集**（用户 2026-12-13 定：素材按字段存，不按整段原文存）。
 *
 * 为什么要有这一份：这些值（谁最关心、经济影响、事件类、量级…）是**深评的入参**。
 * 整段原文存下来，深评取素材还得再解析一遍；一行一个字段，深评直接 `select` 就能拼。
 *
 * 硬规矩：
 * 1. **字段名只在这里定义一次**：评分侧与判读侧都写这一份，别各起一套名；
 * 2. 多值字段（实体、原文引句）**一行一个值**，不拼成一段字符串；
 * 3. `source` 说明这一行是谁写的（scoring / interpretation），同一个字段两边都有时以行的来源区分，
 *    不互相覆盖（深评取哪一份由它自己按 source 选）。
 */

export type NewsMaterialKind = 'text' | 'number' | 'boolean'

export type NewsMaterialFieldDefinition = Readonly<{
  /** 稳定的字段名（存库用，不随界面文案变）。 */
  field: string
  kind: NewsMaterialKind
  /** 人话名（详情页与深评包都用它，不再各处起名）。 */
  label: string
  /** 这个字段天然多值（实体、引句）：一行一个值。 */
  multiple?: true
}>

/** 评分侧写的素材（每一条都来自评分那一问的解析结果）。 */
const scoringFields = [
  { field: 'title', kind: 'text', label: '原题' },
  { field: 'title_zh', kind: 'text', label: '中文标题' },
  { field: 'fact_text', kind: 'text', label: '事实句' },
  { field: 'fact_quote', kind: 'text', label: '原文引句', multiple: true },
  { field: 'event_kind', kind: 'text', label: '事件类' },
  // 关注相关度（r57 P1-3）：0–10 整数，仅关注画像启用时第一问给出；缺席 = 未判/未启用，不补 0。
  { field: 'interest_relevance', kind: 'number', label: '关注相关度' },
  { field: 'entity', kind: 'text', label: '涉及的实体', multiple: true },
  { field: 'magnitude', kind: 'number', label: '量级' },
  // 量级清单四项 + 总分（2026-12-15）：深评与详情页要能逐项看到「这个分怎么算出来的」。
  { field: 'magnitude_s1', kind: 'number', label: '规模' },
  { field: 'magnitude_s2', kind: 'number', label: '波及范围' },
  { field: 'magnitude_s3', kind: 'number', label: '结构性' },
  { field: 'magnitude_s4', kind: 'number', label: '罕见度' },
  { field: 'magnitude_s5', kind: 'number', label: '时效' },
  { field: 'magnitude_score', kind: 'number', label: '量级总分' },
  // 每项依据（模型原话，原样）：详情页「为什么是这一项分」要能直接读。
  { field: 'magnitude_s1_reason', kind: 'text', label: '规模依据' },
  { field: 'magnitude_s2_reason', kind: 'text', label: '波及范围依据' },
  { field: 'magnitude_s3_reason', kind: 'text', label: '结构性依据' },
  { field: 'magnitude_s4_reason', kind: 'text', label: '罕见度依据' },
  { field: 'magnitude_s5_reason', kind: 'text', label: '时效依据' },
  { field: 'systemic', kind: 'boolean', label: '是否系统节点' },
  { field: 'sensitivity', kind: 'text', label: '市场敏感度' },
  { field: 'audience', kind: 'text', label: '谁最关心' },
  { field: 'deep_read', kind: 'boolean', label: '值不值得深读' },
  { field: 'deep_read_reason', kind: 'text', label: '深读理由' },
  { field: 'reason_text', kind: 'text', label: '判定理由' }
] as const satisfies readonly NewsMaterialFieldDefinition[]

/** 判读侧写的素材（每条来自判读那一问的解析结果）。 */
const interpretationFields = [
  { field: 'interpretation_fact', kind: 'text', label: '这条新闻是什么' },
  { field: 'confirmation', kind: 'text', label: '确认状态' },
  { field: 'market', kind: 'text', label: '影响哪个市场' },
  { field: 'transmission', kind: 'text', label: '传导' },
  { field: 'reading_verdict', kind: 'text', label: '读数核对结论' },
  { field: 'reading_contradiction', kind: 'boolean', label: '读数有无矛盾' },
  { field: 'invalidation', kind: 'text', label: '什么情况下这个看法会变' },
  { field: 'economic_impact', kind: 'text', label: '经济影响' },
  { field: 'audience_harmed', kind: 'text', label: '谁受损' },
  { field: 'audience_benefited', kind: 'text', label: '谁受益' },
  { field: 'deep_review_transfer', kind: 'boolean', label: '是否转深评' },
  { field: 'deep_review_reason', kind: 'text', label: '转深评理由' }
] as const satisfies readonly NewsMaterialFieldDefinition[]

export const newsMaterialFields: readonly NewsMaterialFieldDefinition[] = Object.freeze([
  ...scoringFields, ...interpretationFields
])

const byField: ReadonlyMap<string, NewsMaterialFieldDefinition> = new Map(newsMaterialFields.map(definition => [definition.field, definition]))

/** 字段名是否在闭集里（写库前唯一校验点：不认的名字不许进表）。 */
export function newsMaterialFieldOf(field: string): NewsMaterialFieldDefinition | undefined {
  return byField.get(field)
}

export type NewsMaterialSource = 'scoring' | 'interpretation'

/** 素材表的一行：一个字段一个值（多值字段多行）。没有值的列不写。 */
export type NewsMaterialRow = Readonly<{
  itemId: string
  field: string
  source: NewsMaterialSource
  textValue?: string
  numValue?: number
  boolValue?: boolean
  /** 数值字段的单位（如 `usd` / `percent`），文本字段不写。 */
  unit?: string
  /** 这条素材是什么时候产出的（评分/判读完成时刻）。 */
  at: string
}>

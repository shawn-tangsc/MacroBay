import type { NewsMaterialRow } from '../../../contracts/newsMaterialFields'
import type { NewsSentimentRecord } from '@capabilities/intelligence'

/**
 * 评分这一侧拆出来的素材行（用户 2026-12-13：按字段存，不按整段原文存）。
 *
 * 输入是**解析后的判定记录**（不是模型原话）；取不到的字段不写行，不为凑数补空串。
 * 多值字段（实体、原文引句）一行一个值；某问解析失败只落一行 `unit='failed:<码>'`，
 * 三个值全空——不落题面、不落答复。
 */
export function newsScoringMaterialRowsOf(record: NewsSentimentRecord, at: string): readonly NewsMaterialRow[] {
  const rows: NewsMaterialRow[] = []
  const text = (field: string, value: string | undefined): void => {
    const trimmed = value?.trim() ?? ''
    if (trimmed === '') return
    rows.push({ itemId: record.itemId, field, source: 'scoring', textValue: trimmed, at })
  }
  const list = (field: string, values: readonly string[] | undefined): void => {
    for (const value of values ?? []) {
      const trimmed = value.trim()
      if (trimmed !== '') rows.push({ itemId: record.itemId, field, source: 'scoring', textValue: trimmed, at })
    }
  }
  const number = (field: string, value: number | undefined): void => {
    if (typeof value === 'number' && Number.isFinite(value)) rows.push({ itemId: record.itemId, field, source: 'scoring', numValue: value, at })
  }
  const boolean = (field: string, value: boolean | undefined): void => {
    if (typeof value === 'boolean') rows.push({ itemId: record.itemId, field, source: 'scoring', boolValue: value, at })
  }
  const failed = (field: string, state: string | undefined): void => {
    if (state?.startsWith('failed:') !== true) return
    rows.push({ itemId: record.itemId, field, source: 'scoring', unit: state, at })
  }

  text('title', record.title)
  text('title_zh', record.titleZh)
  text('fact_text', record.factText)
  list('fact_quote', record.factQuotes)
  text('event_kind', record.eventKind)
  list('entity', record.entities?.map(entity => entity.name))
  // 量级清单（2026-12-15）：四项与总分各一行，展示档最后写——深评按 item_id 取即可，
  // 不需要再解压题面重算。全缺就都不写（不写 0 冒充「最小」）。
  // 每项一句依据（原样）：详情页「为什么是 2 分」直接读这一行，不用再解析题面。
  text('magnitude_s1_reason', record.impactGrade?.s1Reason)
  text('magnitude_s2_reason', record.impactGrade?.s2Reason)
  text('magnitude_s3_reason', record.impactGrade?.s3Reason)
  text('magnitude_s4_reason', record.impactGrade?.s4Reason)
  text('magnitude_s5_reason', record.impactGrade?.s5Reason)
  number('magnitude_s1', record.impactGrade?.s1)
  number('magnitude_s2', record.impactGrade?.s2)
  number('magnitude_s3', record.impactGrade?.s3)
  number('magnitude_s4', record.impactGrade?.s4)
  number('magnitude_s5', record.impactGrade?.s5)
  number('magnitude_score', record.impactGrade?.score)
  number('magnitude', record.impactGrade?.magnitude)
  boolean('systemic', record.impactGrade?.systemic)
  text('sensitivity', record.impactGrade?.sensitivity)
  text('audience', record.audienceTag)
  boolean('deep_read', record.deepRead === undefined || record.deepRead === 'unanswered' ? undefined : record.deepRead === 'yes')
  text('deep_read_reason', record.deepReadReason)
  text('reason_text', record.reasonText)

  // 解析失败的那一问：只落失败行，不落原文（用户 2026-12-13 明确）。
  failed('fact_text', record.factState)
  failed('title_zh', record.titleTranslationState)
  failed('reason_text', record.reasonState)
  return rows
}

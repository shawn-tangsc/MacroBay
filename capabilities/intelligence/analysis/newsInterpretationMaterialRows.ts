import type { NewsInterpretationRecord } from '@capabilities/briefing/browser'
import type { NewsMaterialRow } from '../contracts/newsMaterialFields'

/**
 * 判读这一侧拆出来的素材行（用户 2026-12-13：按字段存，不按整段原文存）。
 *
 * 输入是**解析后的判读记录**（不是模型原话），一行一个字段；多值字段（这里没有）也是多行。
 * 取不到的字段**不写行**——深评取素材时缺什么就是没有，不拿空串或占位顶上。
 *
 * 为什么单独一个模块：写入口在装配处（素材表归评分侧那条线建），这里只把「记录 → 行」这一段
 * 做成纯函数，用例能直接断言行形状，不用起库。
 */
export function newsInterpretationMaterialRowsOf(
  record: Pick<NewsInterpretationRecord, 'itemId' | 'what' | 'reading' | 'outlook' | 'audience' | 'magnitude' | 'confirmation'>,
  at: string
): readonly NewsMaterialRow[] {
  const rows: NewsMaterialRow[] = []
  const pushText = (field: string, value: string | undefined): void => {
    const text = value?.replace(/^["“”'‘’]+|["“”'‘’]+$/gu, '').trim() ?? ''
    if (text.length === 0) return
    rows.push({ itemId: record.itemId, field, source: 'interpretation', textValue: text, at })
  }
  const pushBool = (field: string, value: boolean | undefined): void => {
    if (typeof value !== 'boolean') return
    rows.push({ itemId: record.itemId, field, source: 'interpretation', boolValue: value, at })
  }
  const pushNum = (field: string, value: number | undefined): void => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return
    rows.push({ itemId: record.itemId, field, source: 'interpretation', numValue: value, at })
  }

  pushText('interpretation_fact', record.what?.action)
  // 确认状态（E1，2026-12-24）：原值三态；没拿到交接判定就缺席，不补默认、不写成未确认。
  pushText('confirmation', record.confirmation)
  pushText('market', record.what?.whyRelated)
  pushText('transmission', record.outlook?.mechanism)
  pushText('invalidation', record.outlook?.invalidationText)
  pushText('economic_impact', record.outlook?.economicImpactText)
  // 三小项受众（用户 2026-12-14）：一行一项，缺哪项不写哪项。「谁最关心」与评分侧同一个字段名，
  // 靠 `source='interpretation'` 区分是谁写的（深评取哪份由它按 source 选）。
  pushText('audience', record.audience?.cared)
  pushText('audience_harmed', record.audience?.harmed)
  pushText('audience_benefited', record.audience?.benefited)
  // 权重评分（2026-12-16）：从申猴第一问来，与旧评分侧同一套字段名；详情页、推送门槛、
  // 深评取素材都按这套字段读，两份不各起名。
  const magnitude = record.magnitude
  if (magnitude !== undefined) {
    // 13 类事件类（S4，2026-12-24）：第一问判出的类落成判读素材行，覆盖准入占位的 `other`
    // （读口按写入时刻先后合并，后写的 interpretation 行生效）。
    pushText('event_kind', magnitude.eventKind)
    pushNum('magnitude', magnitude.magnitude)
    // 关注相关度（r57 P1-3）：仅画像启用时第一问给出；缺席不写行（不补 0）。
    pushNum('interest_relevance', magnitude.interestRelevance)
    pushNum('magnitude_score', magnitude.score)
    pushNum('magnitude_s1', magnitude.s1)
    pushNum('magnitude_s2', magnitude.s2)
    pushNum('magnitude_s3', magnitude.s3)
    pushNum('magnitude_s4', magnitude.s4)
    pushNum('magnitude_s5', magnitude.s5)
    pushText('magnitude_s1_reason', magnitude.s1Reason)
    pushText('magnitude_s2_reason', magnitude.s2Reason)
    pushText('magnitude_s3_reason', magnitude.s3Reason)
    pushText('magnitude_s4_reason', magnitude.s4Reason)
    pushText('magnitude_s5_reason', magnitude.s5Reason)
    pushBool('systemic', magnitude.systemic)
    pushText('sensitivity', magnitude.sensitivity)
  }
  // 读数核对：只有真的核对过（checks 非空）才写结论与有无矛盾；一条读数都没有时这两项缺席，
  // 不拿「都沾不上」冒充核对结论（那是「没核对」，不是核对后的判断）。
  const checks = record.reading?.checks ?? []
  if (checks.length > 0) {
    pushText('reading_verdict', record.reading?.contradiction === true ? '有否证' : '有印证')
    pushBool('reading_contradiction', record.reading?.contradiction)
  }
  // 转深评：判了就写结论；理由缺席就不写理由那一行，不拿空串顶。
  const deepReview = (record as { deepReview?: { transfer: boolean; reason?: string } }).deepReview
  if (deepReview !== undefined) {
    pushBool('deep_review_transfer', deepReview.transfer)
    pushText('deep_review_reason', deepReview.reason)
  }
  return rows
}

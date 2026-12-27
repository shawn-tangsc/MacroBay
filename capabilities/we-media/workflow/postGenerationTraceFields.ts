/**
 * 「交付即落库」的结构化字段解析（2026-12-14 用户与 Chief 定）。
 *
 * 根因：详情原来按 `payload.steps` 的 index 取内容（旧 11 棒时开工卡取 4、大纲取 5、审标题取 10；原 9 棒为 4／5／终审 8；8 棒按步名取）——
 * 认步偏一格，开工卡那格就填进正文、大纲变成正文六段。现在**每一版落库时当场解析**，
 * 且按**步名**取那一步的原文（不按序号），取不到的键写 `null`（不编、不拿别的步凑）。
 *
 * 判据只按行首项名/固定键取，不做内容评判；情绪、好坏一律不在这里判。
 */
import { namedOf, prepRecordOf, type PrepItemName } from '../contracts/postGenerationItems'
import { parsedDeliveryFieldsOf } from '../contracts/postGenerationDeliveryFields'

/**
 * 成品按项收的常量与纯解析已下沉到契约层（2026-12-14）。
 *
 * 它原来在这里，却被契约侧的 `postGenerationDeliveryFields` import（后者又要解析回读，于是互相
 * import）——打包产物里 contracts 先求值，顶层读 `MATERIAL_SHEET_NAMES` 触发 TDZ，应用一启动就崩。
 * 项名表与纯解析本来就是形状，现在住在更低的 `contracts/postGenerationItems`；这里只做转出，
 * 调用方（`postGenerationWorkflow`、详情页）不用改。
 */
export {
  MATERIAL_SHEET_NAMES,
  OUTLINE_NAMES,
  materialSheetOf,
  outlineOf,
  reviewRecordOf,
  type MaterialSheetName,
  type OutlineName,
  type ReviewRecord
} from '../contracts/postGenerationItems'

/** 开工卡 15 项（沿用既有解析：项名固定、顺序固定）。 */
export function prepOfText(text: string): Readonly<Record<PrepItemName, string | null>> {
  return prepRecordOf(text)
}

/**
 * 开工卡 + 大纲那一步 → 开工前 15 项（2026-12-14 Chief：一格占位不许盖真数据）。
 *
 * 第 8 项「逻辑大纲」不是卡产出的——它是写手单独那一步的六段。卡里可能出现
 * 「逻辑大纲：见第 5 步」这种占位（产品经理为防被判缺项补的），按行首项名收会把
 * 真大纲盖成占位。所以这里**卡里那一行一律不认**，只取大纲那一步的原文；
 * 两者都没有就是 `null`（这单没记），拿占位凑等于编。
 * `cardOutlineIgnored` 非 null 时由调用方留痕（不静默丢掉）。
 */
export function prepOfCardAndOutline(
  cardText: string,
  outlineText: string
): Readonly<{ prep: Readonly<Record<PrepItemName, string | null>>; cardOutlineIgnored: string | null }> {
  const fromCard = prepRecordOf(cardText)
  const cardOutline = (fromCard['逻辑大纲'] ?? '').trim()
  const outline = outlineText.trim()
  return Object.freeze({
    prep: Object.freeze({ ...fromCard, 逻辑大纲: outline === '' ? null : outline }),
    cardOutlineIgnored: cardOutline === '' ? null : cardOutline
  })
}

/** 按**步名**取那一棒（契约 §4.2：按步名，不按序号——认步偏一格也不许串）。 */
export function stepNamedOf<T extends Readonly<{ name: string }>>(steps: readonly T[], name: string): T | undefined {
  return steps.find((step) => step.name === name)
}

/** 回执六项（2026-12-14 用户「回执和正文给我分开放」），顺序固定。 */
export const RECEIPT_NAMES = Object.freeze(['爆点', '判断', '依据', '反证', '失效条件', '身份'] as const)
export type ReceiptName = typeof RECEIPT_NAMES[number]
export type ReceiptSnapshot = Readonly<Record<ReceiptName, string | null>>

const emptyReceipt = (): ReceiptSnapshot => {
  const out: Record<string, string | null> = {}
  for (const name of RECEIPT_NAMES) out[name] = null
  return Object.freeze(out) as ReceiptSnapshot
}

/**
 * `fields.回执` 的两种形态都收（契约 §4.2）：
 * ```
 * 对象 → 六键按名取，缺的 null（多出来的键丢掉）；
 * 字符串 → 按行首项名拆（续行并入上一项），也认整行「｜」分隔；
 * ```
 * 认不出的位置一律 null，不从正文段落里猜。
 */
export function receiptItemsOf(value: unknown): ReceiptSnapshot {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const source = value as Record<string, unknown>
    const out: Record<string, string | null> = {}
    for (const name of RECEIPT_NAMES) {
      const item = source[name]
      out[name] = typeof item === 'string' && item.trim() !== '' ? item.trim() : null
    }
    return Object.freeze(out) as ReceiptSnapshot
  }
  if (typeof value !== 'string' || value.trim() === '') return emptyReceipt()
  // 整行「｜」分隔：换成换行再按项名拆（项名在段首，值里的「｜」不受影响）。
  const text = value.includes('｜') ? value.replace(/\s*｜\s*/gu, '\n') : value
  return namedOf(text, RECEIPT_NAMES) as ReceiptSnapshot
}

/**
 * `payload.receipt` 的唯一算法（2026-12-14 契约 §4.2）：从**步名＝正文**那一棒取 `fields.回执`。
 *
 * ```
 * 没有「正文」步        → null（驳回/建群就失败/早停，详情画一行「暂无记录」）
 * 有正文步、没交回执     → 六键全 null（详情逐行「未记录」）
 * ```
 * `fields` 是对象但没有「回执」键、或过渡期按标记认的那一棒没有结构化字段 → 回落
 * `parsedDeliveryFieldsOf('正文', data).回执`（即【回执】段）再拆六项；**绝不从正文段落里猜**。
 */
export function receiptSnapshotOfStep(
  step: Readonly<{ data: string; fields?: Readonly<Record<string, unknown>> }> | undefined
): ReceiptSnapshot | null {
  if (step === undefined) return null
  const fromFields = step.fields === undefined ? undefined : step.fields['回执']
  if (fromFields !== undefined) return receiptItemsOf(fromFields)
  // 按同一张字段表回读（【回执】段）；没有就是六键全 null。
  const parsed = parsedDeliveryFieldsOf('正文', step.data)?.['回执']
  return parsed === undefined || parsed === null ? emptyReceipt() : receiptItemsOf(parsed)
}

/**
 * 旧值→新值的**读侧**映射（2026-12-14 用户与 Chief 定）：写侧只写 `{form:'opinion-comment'}`，
 * 历史行里可能还有 `plan.style`（旧三档：快讯／深度／盘口）——读的时候一律按本表映射成 `form`，
 * **不改写历史行、不迁移**。殿开发读详情时用这一处，别在界面里另写一张表。
 */
export const LEGACY_PLAN_STYLE_FORM: Readonly<Record<string, 'opinion-comment'>> = Object.freeze({
  快讯: 'opinion-comment',
  深度: 'opinion-comment',
  盘口: 'opinion-comment'
})

/**
 * 一份记录里的体裁：新行取 `plan.form`；老行回落 `plan.style`（经上面那张表）；都没有＝null（字段未落）。
 * 返回 null 与 undefined 的区别：null＝字段存在但没记；undefined＝老行根本没有 plan（详情画「字段未落」）。
 */
export function planFormOf(payload: Readonly<Record<string, unknown>>): string | null | undefined {
  const plan = payload.plan
  if (plan === null || plan === undefined) return undefined
  if (typeof plan !== 'object') return null
  const record = plan as Record<string, unknown>
  if (typeof record.form === 'string' && record.form !== '') return record.form
  if (typeof record.style === 'string') return LEGACY_PLAN_STYLE_FORM[record.style] ?? null
  return null
}

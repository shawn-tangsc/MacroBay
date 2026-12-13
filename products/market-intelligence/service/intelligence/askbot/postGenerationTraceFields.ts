/**
 * 「交付即落库」的结构化字段解析（2026-12-14 用户与 Chief 定）。
 *
 * 根因：详情原来按 `payload.steps` 的 index 取内容（开工卡取 4、大纲取 5、审标题取 10）——
 * 认步偏一格，开工卡那格就填进正文、大纲变成正文六段。现在**每一版落库时当场解析**，
 * 且按**步名**取那一步的原文（不按序号），取不到的键写 `null`（不编、不拿别的步凑）。
 *
 * 判据只按行首项名/固定键取，不做内容评判；情绪、好坏一律不在这里判。
 */
import {
  parseReviewOf,
  prepRecordOf,
  recheckVerdictOf,
  type PrepItemName
} from '../../../contracts/postGenerationItems'

/** 素材单七项（苍鳞那一棒），顺序固定。 */
export const MATERIAL_SHEET_NAMES = Object.freeze([
  '事实句', '原文引句', '读数明细', '来源与链接', '发布时间', '传导', '失效条件'
] as const)
export type MaterialSheetName = typeof MATERIAL_SHEET_NAMES[number]

/** 逻辑大纲六段（写手那一棒），顺序固定。 */
export const OUTLINE_NAMES = Object.freeze(['判断', '数据', '换算', '行动', '成本与门槛', '情绪落点'] as const)
export type OutlineName = typeof OUTLINE_NAMES[number]

/** 按行首「项名：值」收定长清单；续行（缩进）并入上一项。 */
function namedOf(text: string, names: readonly string[]): Readonly<Record<string, string | null>> {
  const out: Record<string, string | null> = {}
  for (const name of names) out[name] = null
  let current: string | null = null
  for (const rawLine of text.split('\n')) {
    // 行首允许 ①②③ 这类序号与空括号标记。
    const matched = /^\s*[①②③④⑤⑥⑦⑧⑨⑩\d.、()（）\s]*([^：:\n]{1,12})\s*[：:]\s?(.*)$/u.exec(rawLine)
    const name = matched?.[1]?.trim() ?? ''
    if (names.includes(name)) {
      current = name
      const value = (matched?.[2] ?? '').trim()
      out[name] = value === '' ? (out[name] ?? null) : value
      continue
    }
    if (current !== null && /^(\s{2,}|\t)/u.test(rawLine)) {
      const more = rawLine.trim()
      if (more !== '') out[current] = out[current] === null ? more : `${out[current]}\n${more}`
    }
  }
  return Object.freeze(out)
}

/** 素材单七项：键全在，没交为 null。 */
export function materialSheetOf(text: string): Readonly<Record<MaterialSheetName, string | null>> {
  return namedOf(text, MATERIAL_SHEET_NAMES) as Readonly<Record<MaterialSheetName, string | null>>
}

/** 逻辑大纲六段：键全在，没写为 null。 */
export function outlineOf(text: string): Readonly<Record<OutlineName, string | null>> {
  return namedOf(text, OUTLINE_NAMES) as Readonly<Record<OutlineName, string | null>>
}

/** 开工卡 12 项（沿用既有解析：项名固定、顺序固定）。 */
export function prepOfText(text: string): Readonly<Record<PrepItemName, string | null>> {
  return prepRecordOf(text)
}

/**
 * 开工卡 + 大纲那一步 → 开工前 12 项（2026-12-14 Chief：一格占位不许盖真数据）。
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

export type ReviewRecord = Readonly<{ verdict: string | null; reason: string | null; rounds: number | null }>

/**
 * 三次审各自的结论：卡（审卡与大纲）判 过／不过；正文与标题判 发／不发／不继续。
 * 只收枚举值，别的写法一律 null（不猜、不替它解释）。
 */
export function reviewRecordOf(kind: 'card' | 'draft' | 'title', text: string): ReviewRecord {
  if (kind === 'card') {
    const verdict = recheckVerdictOf(text)
    const reason = /^[^\n]*?[：:]\s*(.+)$/mu.exec(text)?.[1]?.trim() ?? null
    return Object.freeze({
      verdict: verdict === 'pass' ? '过' : verdict === 'reject' ? '不过' : null,
      reason: verdict === 'unknown' ? null : reason,
      rounds: null
    })
  }
  const parsed = parseReviewOf(text)
  return Object.freeze({
    verdict: parsed.verdict ?? null,
    reason: parsed.reason ?? null,
    rounds: parsed.rounds ?? null
  })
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

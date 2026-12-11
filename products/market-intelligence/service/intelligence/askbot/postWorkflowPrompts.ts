/**
 * 成稿工作流的**提示词与解析器**。
 *
 * 2026-12-11 结构改（用户「一步到位」）：真机证明**群里能自己写完**（白鳞候选 → 巳蛇选 → 写手写 →
 * 巳蛇审改 → 定稿，约 4 分钟），所以工作流不再在私聊里问五问，改成：
 * **初判 → 建群＋公告＋开场 → 等群里把定稿交回来（一次长调用）→ 投递 → 解散**。
 * 「白鳞候选／选观点／写手六段／审稿核数」这四问**不再由工作流问**，它们在群里自然发生。
 */
import type { PostStyle } from './postWorkflow'

/** 三套版面的写法差异只有这一句（青鳞不铺垫、墨鳞给字数、金鳞数字打头）。 */
export const STYLE_GUIDE: Readonly<Record<PostStyle, string>> = Object.freeze({
  qinglin: '这一篇用快讯写法：不铺垫、不展开机制，短句为主。',
  molin: '这一篇用深度写法：从具体日期或名单进，讲机制与时间点，全篇 350–450 字。',
  jinlin: '这一篇用盘口写法：数字打头、先判断后原因，机制落到日期。'
})

const STYLE_BY_WORD: Readonly<Record<string, PostStyle>> = Object.freeze({ 快讯: 'qinglin', 深度: 'molin', 盘口: 'jinlin' })

/**
 * 初判（唯一保留的短问）：这一单能不能写、能不能发。
 * 回执形状：`能：快讯／深度／盘口`（版面顺带定），或 `不能：哪条没过＋原因`。
 */
export const GATE_STYLE_QUESTION = '这一单能不能写？能就只回一行「能：快讯」或「能：深度」或「能：盘口」（选一个）；不能就回「不能：哪条没过＋一句原因」。只看两件事：① 有没有一个让人想点开的点；② 这个点对目标读者有没有钱上的价值（读完他知道该拿钱怎么办）。注意：不直接提到币 ≠ 没有传导——地缘／主权债／能源这类，只要链条说得清（事件 → 中间变量 → 币），就按推演型写；这类素材版面选「深度」，回「能：深度」。不要回「能：推演型」——版面只有快讯／深度／盘口三个词。不要写成稿。'

/** 解析初判回执：**以「能」开头**才算过；版面词取不到按快讯并记 `styleDefaulted`。 */
export function parseGateAndStyle(answer: string): Readonly<{
  allowed: boolean
  reason?: string
  style: PostStyle
  styleDefaulted: boolean
}> {
  const text = answer.trim()
  const firstLine = (text.split('\n')[0] ?? '').trim()
  const allowed = firstLine.startsWith('能')
  const word = /快讯|深度|盘口/u.exec(text)?.[0]
  const style = word === undefined ? undefined : STYLE_BY_WORD[word]
  return Object.freeze({
    allowed,
    ...(allowed ? {} : { reason: text }),
    style: style ?? 'qinglin',
    styleDefaulted: style === undefined
  })
}

/**
 * 等群里交定稿的那一问（唯一的长调用，300 秒）。
 * 只要**整篇**：第一行标题，空一行，正文；写不出来只回一行「没有稿」。
 */
export const FINAL_POST_QUESTION = [
  '群里这一单写完没有？',
  '写完了：把「标题＋正文整篇」原样回给我——第一行标题，空一行，下面正文；不要解释、不要加标记、不要再改一个字。',
  '没写完或写不出来：只回一行「没有稿」。'
].join('\n')

/**
 * 「拿回来的算不算一篇稿」——只判**形状**，不判内容（内容由巳蛇在群里定）：
 * 至少两行（标题＋正文）且去空白后不短于 80 字。一句「已完成」「没有稿」都过不了。
 */
export function looksLikePost(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed.length < 60) return false
  const lines = trimmed.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  return lines.length >= 2
}

export const RECEIPT_LABELS = ['爆点', '判断', '依据', '反证', '失效条件', '身份'] as const
export type ReceiptLabel = (typeof RECEIPT_LABELS)[number]
export type ReceiptFields = Readonly<Partial<Record<ReceiptLabel, string>>>

export const FULL_MATERIAL_LABEL = '——以上是这一单的全部材料。'

/** 一问一前缀：`<材料>\n\n<标签>\n\n<当前这一问>`。 */
export function withContext(material: string, question: string): string {
  return `${material}\n\n${FULL_MATERIAL_LABEL}\n\n${question}`
}

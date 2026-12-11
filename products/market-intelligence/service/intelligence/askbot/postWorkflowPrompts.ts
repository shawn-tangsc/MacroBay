/**
 * 成稿工作流的**提示词与解析器**（纯函数：拼问句、按标记行拆段、按固定标签拆回执）。
 *
 * 2026-12-11 效率口径（用户：效率质量要平衡、还有成本）：
 * - **五问不动**：初判＋版面 / 白鳞候选 / 选观点 / 写手六段 / 审稿＋核数＋回执；
 * - **输入瘦身**：只有第一问带全文素材，后续各问带**一次生成、后续复用**的精简版；
 * - 省时间只能省在「重复搬运」，不能省在「判断」上（多选一、真派写手、审稿核数一个都不砍）。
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
 * 初判＋版面合成一问（两个判断本来就是同一件事的两面）。
 * 回执形状：`能：快讯／深度／盘口`，或 `不能：哪条没过＋原因`。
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

/** 白鳞：3 个候选（多选一是「不写报告」的关键，不许巳蛇自己憋一个就写）。 */
export const CANDIDATES_QUESTION = '给这一单 3 个观点候选，只要候选、不要写稿。每个一行，格式「候选N：观点一句话｜依据（可核的事实或读数，带出处）｜按这个观点读者的钱该怎么办」。三个要不一样，不排序、不推荐。'

/** 巳蛇选一个并写卡：观点＋2–3 条论证＋顺序（全篇的承重墙）。 */
/**
 * 选观点那一问（2026-12-11 真机：418 字的一问 45 秒没回来）。
 *
 * 压短的两条：① **候选只给编号＋一句**（每个候选取首句、截到 90 字，不带依据与 moneyAnswer 全文）；
 * ② 指令压成三行。判据不变——仍要求交「观点／论证／顺序」这张卡，只是不再把长候选整段贴进去。
 */
export function pickQuestion(candidates: string): string {
  const brief = candidates
    .split(/\r?\n/u)
    .map((line) => line.trim().replace(/^[-*•]\s*|^\d+[.、)]\s*/u, ''))
    .filter((line) => line !== '' && !/^(观点|论证|顺序|候选|依据|moneyAnswer|为什么)[:：]/u.test(line))
    .slice(0, 3)
    .map((line, index) => `${String(index + 1)}. ${line.length > 90 ? `${line.slice(0, 90)}…` : line}`)
  return [
    '从下面三个候选里挑一个，只写一张卡、不写正文：',
    '观点：一句话',
    '论证：2–3 条，每条一行',
    '顺序：先说哪条（一行）',
    ...brief
  ].join('\n')
}

/** 精简版上限（用户：后续各问带 ≤300 字，不再重贴全文）。 */
export const SMALL_INPUT_MAX_CHARS = 300

/**
 * 后续各问带的**精简版**：一次生成、后续复用，**不许每问重新总结**（那会更慢、也更贵）。
 * 平台今天只能给到「素材标题＋goal 原文」，所以这里做的是**截断**而不是总结——
 * 拿不到结构化摘要就不假装总结。
 */
export function compactMaterial(input: Readonly<{ goal: string; materialTitle?: string }>): string {
  const title = input.materialTitle?.trim() ?? ''
  const body = input.goal.trim()
  const budget = Math.max(0, SMALL_INPUT_MAX_CHARS - (title === '' ? 0 : title.length + 1))
  const clipped = body.length > budget ? `${body.slice(0, budget)}…` : body
  return title === '' ? clipped : `${title}\n${clipped}`
}

const WRITER_MARKERS = ['标题', '身份', '事实', '观点', '预判', '钩子'] as const
export type WriterSegments = Readonly<{
  title: string
  identity: string
  fact: string
  opinion: string
  forecast: string
  hook: string
}>

/** 派写手：**一次调用要六段**（标题与身份句也归写手，巳蛇不代笔）。 */
export function writerPrompt(goal: string, style: PostStyle, card: string): string {
  return [
    `这条帖子按下面这张卡写。素材与意图：「${goal}」`,
    `观点卡：${card.trim()}`,
    `写法：${STYLE_GUIDE[style]}`,
    '按下面六个标记行分段，每段只写那一段：',
    '[[标题]]（情绪冲击＋核心事件，≤20 个汉字，不加引号或标签）',
    '[[身份]]（一句第一人称处境：关心这条的人里的一员，不写头衔）',
    '[[事实]]（一句新闻＋关键数字，数字带出处与时点）',
    '[[观点]]（一句判断＋一句为什么）',
    '[[预判]]（倾向＋接下来看哪个可核的点；无传导就写值得盯哪个节点）',
    '[[钩子]]（一个二选一问题，落在读者身上；不喊单）',
    '不要写回执、过程、署名或任何别的段。'
  ].join('\n')
}

/** 拆六段：标记行必须六个都在且每段非空，否则 `null`（走保底）。 */
export function parseWriterSegments(text: string): WriterSegments | null {
  const found: Partial<Record<(typeof WRITER_MARKERS)[number], string[]>> = {}
  let current: (typeof WRITER_MARKERS)[number] | undefined
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const match = /^\[\[(标题|身份|事实|观点|预判|钩子)\]\]$/u.exec(line)
    if (match?.[1] !== undefined) {
      current = match[1] as (typeof WRITER_MARKERS)[number]
      found[current] = []
      continue
    }
    if (current !== undefined) found[current]!.push(raw)
  }
  const parts = WRITER_MARKERS.map((marker) => (found[marker] ?? []).join('\n').trim())
  if (parts.some((part) => part === '')) return null
  return Object.freeze({
    title: parts[0]!, identity: parts[1]!, fact: parts[2]!, opinion: parts[3]!, forecast: parts[4]!, hook: parts[5]!
  })
}

/**
 * 审稿＋数字校核＋回执，**一次问清**（过程并入这里，不再单问一次）。
 * 第一行固定给结论，代码只认「结论：不发」这一种显式否决——其余一律照发（审稿是模型判断，不是代码卡）。
 */
export function reviewQuestion(body: string): string {
  return [
    '这是这一单的成稿：',
    body,
    '',
    '交三样，按顺序：',
    '1. 第一行固定写「结论：可发」，或「结论：不发：原因」。按八条判据判（数据对不对、观点与事实有没有关、有没有废话、有没有起伏），只判不改写。',
    '2. 数字校核清单：稿里每个数字与引语一条，格式「数字：X｜出处：Y｜时点：Z」，只报不改；查不到的写「查不到」。',
    '3. 回执六项，固定标签行：爆点：／判断：／依据：／反证：／失效条件：／身份：'
  ].join('\n')
}

/** 审稿结论：只把「结论：不发」当显式否决；没写结论不拦（不拿形状卡内容）。 */
export function parseReviewVerdict(answer: string): Readonly<{ deliverable: boolean; reason?: string }> {
  const firstLine = (answer.trim().split('\n')[0] ?? '').trim()
  const match = /^结论[：:]\s*不发[：:]?\s*(.*)$/u.exec(firstLine)
  if (match === null) return Object.freeze({ deliverable: true })
  const reason = (match[1] ?? '').trim()
  return Object.freeze({ deliverable: false, ...(reason === '' ? {} : { reason }) })
}

export const RECEIPT_LABELS = ['爆点', '判断', '依据', '反证', '失效条件', '身份'] as const
export type ReceiptLabel = (typeof RECEIPT_LABELS)[number]
export type ReceiptFields = Readonly<Partial<Record<ReceiptLabel, string>>>

/** 回执按固定标签行拆；没有标签 → `parsed:false`，调用方整段进 processText 并记 `receipt-unparsed`。 */
export function parseReceipt(text: string): Readonly<{ fields: ReceiptFields; parsed: boolean }> {
  const fields: Partial<Record<ReceiptLabel, string>> = {}
  let current: ReceiptLabel | undefined
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line === '') continue
    const match = /^(爆点|判断|依据|反证|失效条件|身份)[：:]\s*(.*)$/u.exec(line)
    if (match?.[1] !== undefined) {
      current = match[1] as ReceiptLabel
      fields[current] = match[2] ?? ''
      continue
    }
    if (current !== undefined) fields[current] = `${fields[current] ?? ''}\n${line}`.trim()
  }
  return Object.freeze({ fields: Object.freeze(fields), parsed: Object.keys(fields).length > 0 })
}

export const FULL_MATERIAL_LABEL = '——以上是这一单的全部材料。'
export const COMPACT_MATERIAL_LABEL = '——以上是这一单的精简版（全文见第一问）。'

/** 一问一前缀：`<材料>\n\n<标签>\n\n<当前这一问>`。第一问传全文，后续传精简版。 */
export function withContext(material: string, question: string, label: string = FULL_MATERIAL_LABEL): string {
  return `${material}\n\n${label}\n\n${question}`
}

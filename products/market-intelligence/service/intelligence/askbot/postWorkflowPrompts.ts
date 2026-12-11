/**
 * 成稿工作流的**提示词与解析器**（2026-12-11 从 `postWorkflow.ts` 抽出来：主文件到 549 行、超 500 门禁）。
 *
 * 这些都是纯函数：拼问句、按标记行拆段、按固定标签拆回执。它们与「流程怎么跑」不是一件事，
 * 抽出来之后主文件只留编排，解析器可以单独测。
 */
import type { PostStyle } from './postWorkflow'

/** 三套版面的写法差异只有这一句（青鳞不铺垫、墨鳞给字数、金鳞数字打头）。 */
export const STYLE_GUIDE: Readonly<Record<PostStyle, string>> = Object.freeze({
  qinglin: '这一篇用快讯写法：不铺垫、不展开机制，短句为主。',
  molin: '这一篇用深度写法：从具体日期或名单进，讲机制与时间点，全篇 350–450 字。',
  jinlin: '这一篇用盘口写法：数字打头、先判断后原因，机制落到日期。'
})

const STYLE_BY_WORD: Readonly<Record<string, PostStyle>> = Object.freeze({ 快讯: 'qinglin', 深度: 'molin', 盘口: 'jinlin' })

export function parseStyleAnswer(answer: string): Readonly<{ style?: PostStyle; reason?: string }> {
  const lines = answer.split('\n')
  const style = STYLE_BY_WORD[(lines[0] ?? '').trim()]
  const reason = lines.slice(1).join('\n').trim()
  return Object.freeze({
    ...(style === undefined ? {} : { style }),
    ...(reason === '' ? {} : { reason })
  })
}

export const RECEIPT_LABELS = ['爆点', '判断', '依据', '反证', '失效条件', '身份'] as const
export type ReceiptLabel = (typeof RECEIPT_LABELS)[number]
export type ReceiptFields = Readonly<Partial<Record<ReceiptLabel, string>>>

const WRITER_MARKERS = ['事实', '观点', '预判', '钩子'] as const

/** 派写手：**一次调用要四段**（分四次会被 ASK_BOT_TARGET_LIMIT=3/60s 挡掉第 4 次）。 */
export function writerPrompt(goal: string, style: PostStyle): string {
  return [
    `这条帖子要写成四段。素材与意图：「${goal}」`,
    `写法：${STYLE_GUIDE[style]}`,
    '按下面四个标记行分段，每段只写那一段，不要标题、身份句、回执、过程或署名：',
    '[[事实]]',
    '（一句新闻＋关键数字，数字带出处与时点）',
    '[[观点]]',
    '（一句判断＋一句为什么）',
    '[[预判]]',
    '（倾向＋接下来看哪个可核的点；无传导就写值得盯哪个节点）',
    '[[钩子]]',
    '（一个二选一问题，落在读者身上；不喊单）'
  ].join('\n')
}

/** 拆四段：标记行必须四个都在且每段非空，否则 `null`（走保底）。 */
export function parseWriterSegments(text: string): Readonly<{
  fact: string
  opinion: string
  forecast: string
  hook: string
}> | null {
  const found: Partial<Record<(typeof WRITER_MARKERS)[number], string[]>> = {}
  let current: (typeof WRITER_MARKERS)[number] | undefined
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const match = /^\[\[(事实|观点|预判|钩子)\]\]$/u.exec(line)
    if (match?.[1] !== undefined) {
      current = match[1] as (typeof WRITER_MARKERS)[number]
      found[current] = []
      continue
    }
    if (current !== undefined) found[current]!.push(raw)
  }
  const parts = WRITER_MARKERS.map((marker) => (found[marker] ?? []).join('\n').trim())
  if (parts.some((part) => part === '')) return null
  return Object.freeze({ fact: parts[0]!, opinion: parts[1]!, forecast: parts[2]!, hook: parts[3]! })
}

/**
 * 回执按**固定标签行**拆（`爆点：` 等）。没有这些标签 → `parsed:false`，调用方整段进 processText
 * 并记 `receipt-unparsed`；**不猜**。
 */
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

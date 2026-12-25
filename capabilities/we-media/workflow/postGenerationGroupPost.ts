/**
 * 从**群里已交的那几棒**拼出成品（2026-12-14 真机：兜底收口把【标题】那一棒当正文推了出去）。
 *
 * 兜底能读到的只有群消息，所以这里按**首行交付标记**认步（与运行时认步同一套标记，不按顺序猜）：
 * ```
 * 【正文】那一棒  → 正文（只取【正文】…【回执】之间，既有切法）
 * 【标题】那一棒  → 标题（三级回落：成品行 / 选定：行 / 候选 1）
 * 【终审】那一棒 → 新单终审；旧记录兼容【审标题】（标题可能挂在这儿）
 * ```
 * 找不到真正文就返回 undefined——调用方**不许拿候选、已交句、审稿话当正文**，也不许推。
 */
import { postBodyOfStep, postOf } from '../contracts/postGenerationPost'

/** 一棒交付的首行标记（与 9 棒交付标记同名，只取这三个用于拼稿）。 */
export const DRAFT_STEP_MARKER = '【正文】'
export const TITLE_STEP_MARKER = '【标题】'
export const FINAL_REVIEW_MARKER = '【终审】'
/** 旧 11 棒记录兼容：旧单审标题那一棒的标记。 */
export const TITLE_REVIEW_MARKER = '【审标题】'

export type GroupPost = Readonly<{ title: string; body: string }>

const firstLineOf = (text: string): string => (text.split('\n')[0] ?? '').trim()

/** 从新到旧找最后一棒带这个标记的消息（同一棒重交过 → 取最后一次）。 */
const lastWithMarker = (messages: readonly string[], marker: string): string | undefined => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const text = messages[index] ?? ''
    if (firstLineOf(text).startsWith(marker)) return text
  }
  return undefined
}

export function postFromGroupMessagesOf(messages: readonly string[]): GroupPost | undefined {
  const draft = lastWithMarker(messages, DRAFT_STEP_MARKER)
  if (draft === undefined) return undefined
  const body = postBodyOfStep(draft).trim()
  // 正文为空（只有标记、没有内容）也算没取到：宁可标「未取到」，不推一段空的。
  if (body === '') return undefined
  const titleStep = lastWithMarker(messages, TITLE_STEP_MARKER) ?? ''
  const reviewStep = lastWithMarker(messages, FINAL_REVIEW_MARKER) ?? lastWithMarker(messages, TITLE_REVIEW_MARKER) ?? ''
  // 与生产同一条切法（标题那一步在前、正文在后，审稿只作标题回落）：
  // postOf 会先认审稿里点名的候选，再认写手成品行，最后候选 1。
  const { title } = postOf(`${titleStep}\n${draft}`, reviewStep)
  return { title: title.trim(), body }
}

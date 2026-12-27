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
import { finalReviewTitleOf, postBodyOfStep, titleMarkerOf } from '../contracts/postGenerationPost'

/** 一棒交付的标记（与 8 棒交付标记同名，只取这几种用于拼稿；标题在正文棒内）。 */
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

/** 新 8 棒正文棒同一段可能同时带【标题】【正文】【回执】：按行首找含【正文】标记的最后一条。 */
const lastBodyMessageOf = (messages: readonly string[]): string | undefined => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const text = messages[index] ?? ''
    if (text.split('\n').some((line) => line.trim().startsWith(DRAFT_STEP_MARKER))) return text
  }
  return undefined
}

export function postFromGroupMessagesOf(messages: readonly string[]): GroupPost | undefined {
  const draft = lastBodyMessageOf(messages)
  if (draft === undefined) return undefined
  const body = postBodyOfStep(draft).trim()
  // 正文为空（只有标记、没有内容）也算没取到：宁可标「未取到」，不推一段空的。
  if (body === '') return undefined
  const reviewStep = lastWithMarker(messages, FINAL_REVIEW_MARKER) ?? lastWithMarker(messages, TITLE_REVIEW_MARKER) ?? ''
  // 与生产同一条标题来源（§9.47.1）：终审只认明确「最终标题：…」；其余只认【标题】成品行（不取评语/标题：泛行）。
  let title = ''
  if (reviewStep !== '') title = finalReviewTitleOf(reviewStep) ?? ''
  if (title === '') {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const found = titleMarkerOf(messages[index] ?? '')
      if (found !== undefined) { title = found; break }
    }
  }
  return { title: title.trim(), body }
}

/**
 * 逐棒真派：开场之后，由工作流一棒一棒 `askOther`，不赌模型「这次记得调工具」。
 *
 * 2026-12-12 真机：管理员在群里说「已交白鳞三个候选」，白鳞根本没交——群里的「已交」是演的。
 * 用户定调：**群是显示器，不是发动机**；真正的推进只能靠返回值。所以：
 *
 *   白鳞出 3 个候选 → 巳蛇选 1 个＋定身份＋点版面 → 对应写手写整篇 → 巳蛇审
 *   → 不过就回写手改一次 → 再过 → 巳蛇自己发（发那一步沿用工作流原有的等回执）。
 *
 * 每一步都记 `first-baton` 之外的 `baton` 日志；任何一步没有返回就收口，不许跳过。
 */

import type { AskOtherResult } from '@platform/desktop/main/bypassEmbed/askBotCrossAsk'

import type { PostStyle } from './postWorkflow'
import { FETCH_CLOSE, FETCH_OPEN, parseFetchedDraft } from './postWorkflowPrompts'
import {
  FIRST_BATON_BOT, GROUP_HOST_BOT, GROUP_KICKOFF_MATERIAL_MAX_CHARS, shortOrderId
} from './publishGroupRequest'
import { readKickoffOriginal } from './publishKickoffMaterial'

/**
 * 第一棒（候选）的问句：开场之后由**工作流自己**派给「白鳞 · 选题」。
 *
 * 为什么不是管理员派：2026-12-12 真机 6:48 那单，管理员只发了 `@巳蛇 … 已交：开场，请初判`——
 * 群内 bot 的 @ 只显示、不唤醒，而且初判在开场之前就做过了。
 */
export function buildFirstBatonGoal(input: Readonly<{
  requestKey: string
  material: string
  materialTitle?: string
}>): string {
  const parsed = readKickoffOriginal({
    goal: input.material,
    ...(input.materialTitle === undefined ? {} : { materialTitle: input.materialTitle }),
    maxChars: GROUP_KICKOFF_MATERIAL_MAX_CHARS
  })
  const orderId = input.requestKey === '' ? '（缺）' : shortOrderId(input.requestKey)
  return [
    '这一单请你先出候选，不要写成稿。',
    `单号：${orderId}`,
    `标题：${parsed.title}`,
    `原文与问题：\n${parsed.original}`,
    '要什么：给三个观点候选，每个＝一句观点＋2–3 条编号论证（各带依据、都答「凭什么」）＋读者的钱怎么办；论证 ①②③ 各占一行。',
    '只在你自己的会话里回，不要在群里点别人的名。'
  ].join('\n')
}

/** 审稿人（主编）：巳蛇本人的完整名。 */
export const REVIEWER_BOT = '巳蛇 · 新闻编辑部'

/** 版面 → 写手完整名（角色表里的 title，不写字面量的名字缩写）。 */
export const WRITER_BOT_BY_STYLE: Readonly<Record<PostStyle, string>> = Object.freeze({
  qinglin: '青鳞 · 快讯',
  molin: '墨鳞 · 深度',
  jinlin: '金鳞 · 盘口'
})

/** 版面 → 给人看的词（问句里用中文，内部键只在本文件里用）。 */
const STYLE_LABEL: Readonly<Record<PostStyle, string>> = Object.freeze({
  qinglin: '快讯', molin: '深度', jinlin: '盘口'
})

/** 一棒里带进下一棒的材料上限：够模型看懂，又不把单条撑大。 */
export const BATON_CARRY_MAX_CHARS = 3000

/** 贴群一段的上限：超了分条发，**不删改内容**（用户 2026-12-12：产物的原文必须进群）。 */
export const BATON_PASTE_CHUNK_CHARS = 1800

/** 退回写手改稿最多几轮（改两轮仍不过就收口）。 */
export const MAX_REVISIONS = 2

/**
 * 把一棒产物原样贴进群（交管理员代发）。`ask_bot` 的答案只回到工作流和那个人手里，
 * 群里默认看不到——所以每棒拿到回答后，工作流立刻让管理员贴原文。
 */
export function buildPasteGoal(input: Readonly<{
  groupName: string
  who: string
  what: string
  payload: string
  next: string
  part?: number
  parts?: number
}>): string {
  const seq = input.parts !== undefined && input.parts > 1 ? `（第 ${input.part ?? 1}/${input.parts} 段）` : ''
  return [
    `请把下面这段原样发到群「${input.groupName}」里，只发这一段，不要总结、不要改写：`,
    `已交：${input.who} 交的 ${input.what}${seq}`,
    '---',
    input.payload,
    '---',
    `请 ${input.next}`
  ].join('\n')
}

/** 按段落上限切块（尽量在换行处切，切不动就按字符切）。 */
export function chunkPayload(text: string): string[] {
  if (text.length <= BATON_PASTE_CHUNK_CHARS) return [text]
  const chunks: string[] = []
  let rest = text
  while (rest.length > BATON_PASTE_CHUNK_CHARS) {
    const window = rest.slice(0, BATON_PASTE_CHUNK_CHARS)
    const cut = Math.max(window.lastIndexOf('\n'), window.lastIndexOf('。'))
    const at = cut > BATON_PASTE_CHUNK_CHARS / 2 ? cut + 1 : BATON_PASTE_CHUNK_CHARS
    chunks.push(rest.slice(0, at))
    rest = rest.slice(at)
  }
  if (rest !== '') chunks.push(rest)
  return chunks
}

const clip = (text: string): string =>
  text.length <= BATON_CARRY_MAX_CHARS ? text : `${text.slice(0, BATON_CARRY_MAX_CHARS)}\n[已截断]`

export function buildPickGoal(candidates: string): string {
  return [
    '白鳞交来三个候选：',
    clip(candidates),
    '',
    '你是主编：从里面选 1 个，并定三样——身份（写给谁）、版面（快讯／深度／盘口）、为什么选它。',
    '只回这三样，不要写正文。'
  ].join('\n')
}

export function buildWriteGoal(input: Readonly<{ choice: string; style: PostStyle; material: string }>): string {
  return [
    `版面：${STYLE_LABEL[input.style]}`,
    '已定的观点与身份：',
    clip(input.choice),
    '',
    '素材：',
    clip(input.material),
    '',
    `请写整篇正文，用 ${FETCH_OPEN} 与 ${FETCH_CLOSE} 包住，标题在正文第一行；只写正文，不要过程说明。`
  ].join('\n')
}

export function buildReviewGoal(draft: string): string {
  return [
    '写手交来正文：',
    clip(draft),
    '',
    '你是主编：审这一篇。过就只回一行「过」；不过就回「不过：要改哪几处」（逐条写清），不要自己改稿。'
  ].join('\n')
}

export function buildReviseGoal(input: Readonly<{ draft: string; review: string }>): string {
  return [
    '主编打了回来：',
    clip(input.review),
    '',
    '上一版正文：',
    clip(input.draft),
    '',
    `请按主编点的那几处改，交整篇，用 ${FETCH_OPEN} 与 ${FETCH_CLOSE} 包住。`
  ].join('\n')
}

/** 审稿回执：以「过」开头才算过；「不过／要改／拿不准」都算不过。 */
export function reviewPassed(review: string): boolean {
  const head = review.trim()
  if (head === '') return false
  if (head.startsWith('不过')) return false
  return head.startsWith('过')
}

export type BatonChainResult = Readonly<{
  ok: boolean
  candidates: string
  choice: string
  draft: string
  review: string
  /** 写手写了几版（1＝一次过；2＝被打回改了一次）。 */
  drafts: number
  calls: number
  inputChars: number
  outputChars: number
  code?: string
}>

type ChainInput = Readonly<{
  requestKey: string
  /** 产物贴到哪个群（管理员代发）。 */
  groupName: string
  style: PostStyle
  material: string
  materialTitle?: string
  askOther: (input: { botName: string; goal: string }) => Promise<AskOtherResult>
  withDeadline: (work: Promise<AskOtherResult>) => Promise<AskOtherResult>
  overBudget: () => boolean
  logStep: (step: string, chars: number, outcome: 'ok' | 'failed', ms: number) => void
  now: () => number
}>

export async function runBatonChain(input: ChainInput): Promise<BatonChainResult> {
  let calls = 0
  let inputChars = 0
  let outputChars = 0
  /** 每棒产物贴群：失败只记 warn，不拦链子。 */
  const paste = async (who: string, what: string, payload: string, next: string): Promise<void> => {
    if (payload.trim() === '') return
    const chunks = chunkPayload(payload)
    for (const [index, chunk] of chunks.entries()) {
      const goal = buildPasteGoal({
        groupName: input.groupName, who, what, payload: chunk, next, part: index + 1, parts: chunks.length
      })
      try {
        const replied = await input.withDeadline(input.askOther({ botName: GROUP_HOST_BOT, goal }))
        calls += 1
        const ok = replied.ok && replied.status === 'ok'
        input.logStep('baton-paste', goal.length, ok ? 'ok' : 'failed', 0)
      } catch {
        input.logStep('baton-paste', goal.length, 'failed', 0)
      }
    }
  }
  const empty = (code: string, parts: Partial<BatonChainResult> = {}): BatonChainResult => Object.freeze({
    ok: false, candidates: '', choice: '', draft: '', review: '', drafts: 0,
    calls, inputChars, outputChars, code, ...parts
  })
  const ask = async (botName: string, step: string, goal: string): Promise<string | undefined> => {
    if (input.overBudget()) return undefined
    const begin = input.now()
    const replied = await input.withDeadline(input.askOther({ botName, goal }))
    calls += 1
    inputChars += goal.length
    const ok = replied.ok && replied.status === 'ok'
    const text = ok ? (replied.text ?? '') : ''
    if (ok) outputChars += text.length
    input.logStep(step, goal.length, ok ? 'ok' : 'failed', input.now() - begin)
    if (!ok) return undefined
    return text
  }

  // 1) 白鳞出候选
  const candidates = await ask(FIRST_BATON_BOT, 'baton-candidates', buildFirstBatonGoal({
    requestKey: input.requestKey, material: input.material,
    ...(input.materialTitle === undefined ? {} : { materialTitle: input.materialTitle })
  }))
  if (candidates === undefined) return empty('candidates-missing')
  await paste(FIRST_BATON_BOT, '三个候选', candidates, `${REVIEWER_BOT} 选一个、定身份、点版面`)

  // 2) 巳蛇选 1 个、定身份与版面
  const choice = await ask(REVIEWER_BOT, 'baton-pick', buildPickGoal(candidates))
  if (choice === undefined) return empty('pick-missing', { candidates })
  await paste(REVIEWER_BOT, '选定的观点与身份', choice, `${WRITER_BOT_BY_STYLE[input.style]} 写正文`)

  // 3) 对应写手写整篇
  const writer = WRITER_BOT_BY_STYLE[input.style]
  const draftOf = (text: string): string => parseFetchedDraft(text) ?? text
  const firstDraft = await ask(writer, 'baton-draft', buildWriteGoal({ choice, style: input.style, material: input.material }))
  if (firstDraft === undefined) return empty('draft-missing', { candidates, choice })
  await paste(writer, '正文', draftOf(firstDraft), `${REVIEWER_BOT} 审`)

  // 4) 巳蛇审；不过就把「要改哪几处」原样退回同一位写手改，最多改两轮（第三版仍不过就收口）。
  let draft = draftOf(firstDraft)
  let drafts = 1
  let review = await ask(REVIEWER_BOT, 'baton-review', buildReviewGoal(draft))
  if (review === undefined) return empty('review-missing', { candidates, choice, draft, drafts })
  await paste(REVIEWER_BOT, '审稿结论', review, '按结论往下走')
  while (!reviewPassed(review) && drafts - 1 < MAX_REVISIONS) {
    const revised = await ask(writer, 'baton-draft', buildReviseGoal({ draft, review }))
    if (revised === undefined) return empty('revise-missing', { candidates, choice, draft, review, drafts })
    drafts += 1
    draft = draftOf(revised)
    await paste(writer, '改后的正文', draft, `${REVIEWER_BOT} 再审`)
    review = await ask(REVIEWER_BOT, 'baton-review', buildReviewGoal(draft))
    if (review === undefined) return empty('review-missing', { candidates, choice, draft, drafts })
    await paste(REVIEWER_BOT, '审稿结论', review, '按结论往下走')
  }
  return Object.freeze({
    ok: reviewPassed(review), candidates, choice, draft, review,
    drafts, calls, inputChars, outputChars,
    ...(reviewPassed(review) ? {} : { code: 'review-failed' })
  })
}

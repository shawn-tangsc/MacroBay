/**
 * 开场之后的**并行前置**：这是群，互不依赖的部分同时派（2026-12-12 用户定）。
 *
 * 现在的调度方仍是管理员（bot 之间叫不醒，只有管理员能 delegate_work），所以「并行」= 工作流
 * 给管理员**一条**请求，里面列清楚同一时刻要派的几棒，每棒一条【开工】；串行部分仍走巡检。
 *
 * 派谁由**巳蛇的初判**决定：它说「要子鼠读数」就加子鼠，「要辰龙判传导」就加辰龙；没说就只派白鳞。
 * 任何一份没回来都不阻塞（管理员那条请求到点就收），缺的记 `partial`，写进给巳蛇的材料里。
 */

import { GROUP_HOST_BOT } from './publishGroupRequest'
import { outlineQuestion, parseCardItems, parseOutline } from './postWorkflowPrompts'
import { outlineTextFromChat } from './postCardTraces'

/** 各棒原话：初判／选观点／审稿（并进大纲那一问，不新增调用）。 */
function parseRawLines(text: string): Readonly<{ premises: string | null; choice: string | null; reviewOriginal: string | null }> {
  const lines = text.split('\n').map((line) => line.trim())
  const pick = (label: string): string | null => {
    const line = lines.find((item) => item.startsWith(`${label}：`))
    if (line === undefined) return null
    const value = line.slice(label.length + 1).trim()
    return value === '' || value === '缺' ? null : value
  }
  return Object.freeze({ premises: pick('初判'), choice: pick('选观点'), reviewOriginal: pick('审稿') })
}

export { outlineQuestion }

/** 出候选那一棒永远要派（角色表里的 title）。 */
export const CANDIDATE_BOT = '白鳞 · 选题'
/** 读数（行情／币／股票类素材）。 */
export const QUOTE_BOT = '子鼠 · 行情观察台'
/** 传导链（宏观／政策／监管类素材）。 */
export const MACRO_BOT = '辰龙 · 宏观研究所'

export type ParallelNeeds = Readonly<{ quotes: boolean; macro: boolean }>

/** 从初判回执里读「要不要读数／要不要判传导」；读不到就当不要（不猜）。 */
export function parseParallelNeeds(answer: string): ParallelNeeds {
  const text = answer.trim()
  return Object.freeze({
    quotes: /要子鼠读数|子鼠.*读数|需要.*读数|要.*读数/u.test(text),
    macro: /要辰龙判传导|辰龙.*传导|需要.*传导|要.*传导/u.test(text)
  })
}

/** 这一单要同时派出去的几棒（顺序固定，便于用例断言）。 */
export function parallelBatonNames(needs: ParallelNeeds): string[] {
  return [CANDIDATE_BOT, ...(needs.quotes ? [QUOTE_BOT] : []), ...(needs.macro ? [MACRO_BOT] : [])]
}

/** 每棒一句话：要什么（管理员按这句话派活）。 */
const WANT_OF: Readonly<Record<string, string>> = Object.freeze({
  [CANDIDATE_BOT]: '出三个观点候选（每个＝一句观点＋2–3 条编号论证＋读者的钱怎么办）',
  [QUOTE_BOT]: '给这一单标的的关键读数（每条带出处与时点）',
  [MACRO_BOT]: '判这条的传导链（机制＋时间窗，说得清就写，说不清就回「判不了」）'
})

export function buildParallelDispatchGoal(input: Readonly<{ groupName: string; names: readonly string[] }>): string {
  const lines = input.names.map((name) => `· 派给「${name}」：${WANT_OF[name] ?? '按这一棒该交的东西做'}；派之前先在群里发一行【开工】${name} 开始 ${stepOf(name)}（单号 #XXXX）。`)
  return [
    `群里「${input.groupName}」这一单现在**同时**派下面这几棒（互不依赖，别一个一个来）：`,
    ...lines,
    '每一棒都用 delegate_work 真派（填完整名），不要只 @；几棒可以连着派，不用等前一棒回来。',
    '派完只回一行：PARALLEL:ok'
  ].join('\n')
}

function stepOf(name: string): string {
  if (name === CANDIDATE_BOT) return '出候选'
  if (name === QUOTE_BOT) return '拿读数'
  if (name === MACRO_BOT) return '判传导'
  return '干活'
}

export type ParallelDispatchResult = Readonly<{ ok: boolean; calls: number; chars: number; code?: string }>

export async function dispatchParallel(input: Readonly<{
  requestKey: string
  groupName: string
  gateAnswer: string
  askOther: (goal: { botName: string; goal: string }) => Promise<import('@platform/desktop/main/bypassEmbed/askBotCrossAsk').AskOtherResult>
  withDeadline: (work: Promise<import('@platform/desktop/main/bypassEmbed/askBotCrossAsk').AskOtherResult>) => Promise<import('@platform/desktop/main/bypassEmbed/askBotCrossAsk').AskOtherResult>
  overBudget: () => boolean
  logStep: (step: string, chars: number, outcome: 'ok' | 'failed', ms: number) => void
  now: () => number
}>): Promise<ParallelDispatchResult> {
  const names = parallelBatonNames(parseParallelNeeds(input.gateAnswer))
  const goal = buildParallelDispatchGoal({ groupName: input.groupName, names })
  if (input.overBudget()) return Object.freeze({ ok: false, calls: 1, chars: goal.length, code: 'budget-exceeded' })
  const begin = input.now()
  const replied = await input.withDeadline(input.askOther({ botName: GROUP_HOST_BOT, goal }))
  const ok = replied.ok && replied.status === 'ok'
  input.logStep('parallel-dispatch', goal.length, ok ? 'ok' : 'failed', input.now() - begin)
  if (!ok) {
    // 不阻塞主路：缺的那几份记为 partial，写进给巳蛇的材料里。
    console.warn(JSON.stringify({ marker: 'partial', requestKey: input.requestKey, missing: names.join('、') }))
  }
  return Object.freeze({ ok, calls: 1, chars: goal.length })
}

/** 取稿之后问一次大纲（巳蛇自己写的那份原文），写进这一版留痕；失败只 warn、不阻塞。 */
export async function capturePostOutline(input: Readonly<{
  requestKey: string
  askOutline: () => Promise<string | undefined>
  /** 问的是谁（诊断用，不参与判断）。 */
  askTarget?: string
  board?: Readonly<{ setVersionTraces?: (postId: string, version: number, traces: Readonly<Record<string, unknown>>) => void }>
  /** 工作流自己攒的六棒时间线（中文名取自 POST_STEP_LABELS）；ms／who 认不出时不写。 */
  timeline?: readonly Readonly<{ at: number; step: string; ms?: number; outcome: string; who?: string }>[]
  /** 建群那一刻算出的成员表。 */
  members?: readonly string[]
  /** 改稿轮次（用 draft-poll 的 attempt 推）。 */
  reviewRounds?: number
  /** 轮询攒下的群发言：带固定前缀的行整行都在这里，先从它抄，抄不到才问（2026-12-13）。 */
  chat?: readonly Readonly<{ round: number; at: number; lines: readonly string[] }>[]
  log: (event: string, fields: Record<string, unknown>) => void
}>): Promise<void> {
  // 2026-12-13 口径反转（Chief 定，用户「啥都不是」之后）：**先问，问不到再抄群**。
  // 理由是真机量出来的：那一问 8.9 秒就回来了，只回 42 个字——不是模型不会答，是问题没给形状；
  // 而直接问能拿到整段，不受群消息 50 字摘要限制。靠群回执解析才是那条不完整的路。
  const askBegin = Date.now()
  let asked: string | undefined
  try {
    asked = await input.askOutline()
  } catch {
    asked = undefined
  }
  const askedOutline = asked === undefined ? null : parseOutline(asked)
  // 诊断（2026-12-13）：只知道超时不知道卡在哪——把谁、多久、回来多长、回来像不像那个形状都记下来。
  input.log('ask-bot-post-step', {
    requestKey: input.requestKey, step: 'traces-ask', target: input.askTarget ?? 'unknown',
    ms: Date.now() - askBegin, chars: asked?.length ?? 0,
    outcome: asked === undefined ? 'failed' : 'ok',
    chainSteps: askedOutline?.chainSteps?.length ?? 0
  })
  // 群回执降级成补充：只补问回来缺的那几项（解析按行取第一个命中，所以问回来的必须排前面）。
  const chatText = outlineTextFromChat(input.chat ?? [])
  let text: string | undefined = asked
  let source = asked === undefined ? 'none' : 'ask'
  // 群回执永远排在后面当补充：同一项两处都有时，解析取第一处命中 → 问回来的那份说了算。
  if (chatText !== '') {
    text = text === undefined ? chatText : `${text}\n${chatText}`
    source = source === 'ask' ? 'both' : 'chat'
  }
  input.log('ask-bot-post-step', { requestKey: input.requestKey, step: 'traces-source', outcome: source, chars: text?.length ?? 0 })
  // 自证入口（2026-12-12 用户问「数据为什么都没有」）：这一格要么有值、要么说清为什么空。
  const empty = (reason: string): void => {
    input.log('ask-bot-post-step', { requestKey: input.requestKey, step: 'traces-empty', outcome: 'failed', reason })
    console.warn(JSON.stringify({ marker: 'traces-empty', requestKey: input.requestKey, reason }))
  }
  if (input.board?.setVersionTraces === undefined) return empty('no-board')
  const parsed = text === undefined ? { chainSteps: null, beats: null, segments: null } : parseOutline(text)
  const card = text === undefined ? null : parseCardItems(text)
  if (card === null || card.material === null || card.question === null || card.moneyAnswer === null) {
    console.warn(JSON.stringify({ marker: 'card-missing', requestKey: input.requestKey }))
  }
  if (parsed.chainSteps === null) {
    input.log('ask-bot-post-step', { requestKey: input.requestKey, step: 'chain-missing', outcome: 'failed' })
    console.warn(JSON.stringify({ marker: 'chain-missing', requestKey: input.requestKey }))
  }
  const filledEarly = [
    parsed.chainSteps, parsed.beats, parsed.segments, card?.material, card?.question,
    card?.audience, card?.conduction, card?.readings, card?.moneyAnswer, card?.layout,
    card?.candidates, card?.brief
  ].filter((value) => value !== null && value !== undefined).length
  // 键要在：缺的那项写 null，不替它编。
  input.board?.setVersionTraces?.(input.requestKey, 1, {
    chainSteps: parsed.chainSteps, beats: parsed.beats, segments: parsed.segments,
    material: card?.material ?? null, question: card?.question ?? null,
    audience: card?.audience ?? null, conduction: card?.conduction ?? null,
    readings: card?.readings ?? null, moneyAnswer: card?.moneyAnswer ?? null,
    layout: card?.layout ?? null, candidates: card?.candidates ?? null,
    brief: card?.brief ?? null,
    // 论证 ①②③ 与心情若已由开工卡解析出真值就写；否则不写这两个键，别用 null 覆盖前面的结果。
    ...(card?.arguments == null ? {} : { arguments: card.arguments }),
    ...(card?.emotion == null ? {} : { emotion: card.emotion }),
    // 时间线／成员／改稿轮次／各棒原话：缺项写 null，键照写。
    timeline: input.timeline ?? null,
    members: input.members ?? null,
    reviewRounds: input.reviewRounds ?? null,
    ...(() => {
      const raws = text === undefined ? { premises: null, choice: null, reviewOriginal: null } : parseRawLines(text)
      return { premises: raws.premises, choice: raws.choice, reviewOriginal: raws.reviewOriginal }
    })()
  })
  // 空也要把 null 键写进去（「键要在」），但必须同时留一条 traces-empty 说明原因。
  if (filledEarly === 0) { empty(text === undefined ? 'ask-failed-or-timeout' : 'parse-empty'); return }
  input.log('ask-bot-post-step', { requestKey: input.requestKey, step: 'traces-written', outcome: 'ok', keys: filledEarly,
    chainSteps: parsed.chainSteps?.length ?? 0, readings: card?.readings?.length ?? 0, candidates: card?.candidates?.length ?? 0 })
  console.warn(JSON.stringify({ marker: 'traces-written', requestKey: input.requestKey, keys: filledEarly,
    chainSteps: parsed.chainSteps?.length ?? 0, readings: card?.readings?.length ?? 0 }))
}

/**
 * 轮询空答兜底（2026-12-12 真机 #S1ER）：连续 3 轮 none 就主动催一次
 * 「下一棒是谁、现在卡在哪」，只催一次，记 poll-stall-nudge；不抬轮询上限。
 */
/** 大纲那一问要回六步＋三拍＋五段＋开工卡，比别的问重：120 秒，且失败绝不改终态。 */
export const OUTLINE_TIMEOUT_MS = 120_000

export function createStallNudge(input: Readonly<{
  requestKey: string
  groupName: string
  askOther: (goal: { botName: string; goal: string }) => Promise<import('@platform/desktop/main/bypassEmbed/askBotCrossAsk').AskOtherResult>
  logStep: (step: string, chars: number, outcome: 'ok' | 'failed', ms: number) => void
}>): (outcome: 'wait' | 'draft' | 'none') => Promise<void> {
  let noneStreak = 0
  let fired = false
  return async (outcome) => {
    if (outcome === 'none') noneStreak += 1
    else if (outcome === 'draft') noneStreak = 0
    if (fired || noneStreak < 3) return
    fired = true
    const goal = `群里「${input.groupName}」这一单已经连续 3 轮没有任何回答。请你看一眼群里最近几条：下一棒该谁、现在卡在哪，用 delegate_work 把该动的那个人真叫起来（只 @ 不算派）。只回一行：NUDGE:ok <派给了谁>`
    const replied = await input.askOther({ botName: GROUP_HOST_BOT, goal }).catch(() => null)
    input.logStep('poll-stall-nudge', goal.length, replied !== null && replied.ok ? 'ok' : 'failed', 0)
    console.warn(JSON.stringify({ marker: 'poll-stall-nudge', requestKey: input.requestKey }))
  }
}

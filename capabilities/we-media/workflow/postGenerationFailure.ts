/**
 * 失败的「为什么」那一句（用户 2026-12-14 真机：殿上写的是「卡在 巳蛇 · 新闻编辑部…」——
 * 那不是原因，只说了谁卡住，还被人截成半句）。
 *
 * 规则（Chief 2026-12-14）：
 * 1. detail 必须是「为什么没成」，人话，先说原因；
 * 2. 「卡在 X」这种只写人的说法不许再当原因；要提人时放在原因之后（括号里）；
 * 3. 一句话内说清，不依赖读者点开详情；不带内部码、不带「第 N 棒」。
 *
 * 这里只拼句子，不判断成败——判据在 `postGenerationWorkflow` 的 ledger 里。
 */

/** detail 的长度口径：一句话、一行显示得下（含姓名约 60 字）。 */
export const FAILURE_DETAIL_MAX_CHARS = 60

/** 「某一步没交」：先写没交什么，再在括号里说是谁的活。 */
export function undeliveredFailureOf(what: string, who: string): string {
  return `${what}还没交，流程停在这一步（写手：${who}）`
}

/** 「开工卡缺关键项」：缺哪项先说（它是没进写手那一步的直接原因）。 */
export function prepMissingFailureOf(missing: readonly string[], who: string): string {
  return `开工卡缺 ${missing.join('、')}，没进写手那一步（写手：${who}）`
}

/** 「审稿连续 N 轮打回、仍未通过」：打回与轮次先说，审稿人放括号里。 */
export function reviewRejectFailureOf(what: string, rounds: number, reviewer: string): string {
  return `${reviewLabelOf(what)}连续 ${String(Math.max(1, Math.round(rounds)))} 轮打回，仍未通过（审稿人：${reviewer}）`
}

/** §9.50 终审退回改稿到上限仍不过的终局原因（写清卡在哪一句 + 审稿人）。 */
export function finalReviewRoundsFailureOf(verdictReason: string, rounds: number, reviewer: string): string {
  return `终审退回改稿 ${String(Math.max(1, Math.round(rounds)))} 轮后仍未通过：${verdictReason}（审稿人：${reviewer}）`
}

/**
 * 审稿结论二选一：写了「打回 / 不过」才是打回（带轮次）；只写了别的（或空）＝没落定，
 * 不替审稿编一个「不过」（用户 2026-12-14：失败文案不许模型临场编理由）。
 */
export function reviewFailureOf(what: string, verdictReason: string, rounds: number, reviewer: string): string {
  return /打回/u.test(verdictReason)
    ? reviewRejectFailureOf(what, rounds, reviewer)
    : reviewUndecidedFailureOf(what, reviewer)
}

/** 「审稿结论没落定」：只写没写清，不替审稿编一个「不过」。 */
export function reviewUndecidedFailureOf(what: string, reviewer: string): string {
  return `${reviewLabelOf(what)}没写清「发 / 不发」，流程停在这一步（审稿人：${reviewer}）`
}

/** 审稿对象名：终审已经带「审」语义，不再叠成「审终审」。 */
function reviewLabelOf(what: string): string {
  return what === '终审' ? '终审' : `审${what}`
}

/** §9.32 终审结束但成稿门槛未过（没等到终审有效时间/没有有效成品标题）。 */
export function finalNotReadyFailureOf(reviewer: string): string {
  return `终审没等到可发布的成稿，稿没发出去（审稿人：${reviewer}）`
}

/**
 * 「到点认输」：先写为什么还没走完（有 `extra` 就用它，没有就写超时停了多久）、停在哪一步，
 * 最后一句是谁说的放括号里。认不出发言者时如实写，不拿「未知」当人名。
 */
/** 时限说人话：不到一分钟按秒报（用例注入的短时限不许写成「10 分钟」）。 */
export function limitLabelOf(limitSeconds: number): string {
  const seconds = Math.max(1, Math.round(limitSeconds))
  return seconds >= 60 ? `${String(Math.max(1, Math.round(seconds / 60)))} 分钟` : `${String(seconds)} 秒`
}

export function timeoutFailureOf(input: Readonly<{
  limitSeconds: number
  /** 中文步骤名（不写「第 N 棒」）。 */
  stage: string
  /** 这一步在等谁交（业务给的成员名）；认不出就不出现。 */
  waitingFor?: string
  /** 群里最后一条真话是谁说的；认不出传空串。 */
  lastSaidBy: string
  /** 业务另有的直接原因（如「开工卡缺 体裁」）；没有就空。 */
  extra?: string
}>): string {
  // 说人话（用户 2026-12-14：读者不该看到「10 分钟超时」这种内行话）：只写卡在哪一步、在等谁；
  // 时限数字只进日志（`limitLabelOf` 仍留给日志与内部诊断用）。
  const waiting = input.waitingFor === undefined || input.waitingFor.trim() === '' ? '' : `，等的是 ${input.waitingFor}`
  const human = `卡在${input.stage}${waiting}，稿没走完`
  return input.extra === undefined || input.extra === ''
    ? human
    : `${input.extra}（${human}）`
}

/**
 * 兜底上限到了（用户 2026-12-14：这是**唯一**按总时长收口的地方，detail 必须写明「兜底上限」）。
 * 平时不按总时长判死——群里还在写就继续等，判「停」看的是多久没有新消息（运行时那边判）。
 */
export function hardCapFailureOf(input: Readonly<{
  limitSeconds: number
  /** 中文步骤名（不写「第 N 棒」）。 */
  stage: string
  waitingFor?: string
  lastSaidBy: string
}>): string {
  const waiting = input.waitingFor === undefined || input.waitingFor.trim() === '' ? [] : [`等的是 ${input.waitingFor}`]
  const last = input.lastSaidBy.trim() === '' ? '最后一句没人认得出是谁' : `最后一句是 ${input.lastSaidBy}`
  return `到了兜底上限 ${limitLabelOf(input.limitSeconds)}，还没结算，停在${input.stage}（${[...waiting, last].join('；')}）`
}

/** 连运行时原话都没有：如实写「未记录」，不编理由、不点名假卡点。 */
export function noReasonFailureOf(who: string): string {
  return `没走完，原因未记录（写手：${who}）`
}

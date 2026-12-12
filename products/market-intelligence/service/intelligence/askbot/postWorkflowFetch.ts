import type { AskOtherResult } from '@platform/desktop/main/bypassEmbed/askBotCrossAsk'

import { EMPTY_CARD_TRACES, cardTracesOf, parseCardTraces, type CardTraces } from './cardTraces'
import type { GroupRoomRef, GroupTailResult } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupRead'

import { readGroupMaterial, type GroupMaterial, type GroupMaterialKind } from './postGroupMaterial'
import { GROUP_HOST_BOT } from './publishGroupRequest'
import { shortOrderFor } from './shortOrderAlias'
import {
  CONCLUSION_CLOSE, CONCLUSION_OPEN, DRAFT_POLL_WAIT_TOKEN, NUDGE_MARKER, NUDGE_MAX_TOTAL, NUDGE_MIN_GAP_MS, NUDGE_QUIET_ROUNDS, draftPollQuestion, nudgeQuestion,
  findUnverifiedHandovers, parseFetchedDraft, parseGroupConclusion, parseLastSpeaker, parseNudgeReply, reviewPassedIn,
  normalizeReceiptLines, parseCardOk, parseChat, parsePassOk, parsePublishFailure, parsePublished, publishPollQuestion
} from './postWorkflowPrompts'

/**
 * 轮询取稿（2026-12-12 真机：小道童**不会等**）。
 *
 * 00:25:17 那次「开场并等稿」17.8 秒就返回 11 个字——它发完开场就答了，不会挂着等群里写完。
 * 所以改成：开场只发；发完每隔 60 秒问一次「写完了吗」，写完回稿就停。
 *
 * 四条边界：
 * - **最多问 5 次**（约 5 分钟），绝不无限轮询；
 * - 间隔 60 秒是对着「每目标每 60 秒 3 次」的配额定的，**不许为了快改成 5 秒**；
 * - 撞 `quota-exceeded` 是限速不是失败：等一个窗口再问**同一次**一次，不抬限额、不放弃；
 * - `WAIT` 只表示还没写完；既不是 `WAIT` 也没有 `<稿>`（比如「好的」）一样算「没写完」，继续下一轮。
 *
 * `<结论>` 只用来告诉用户发生了什么（驳回/终止/完成），**不参与发不发**——发不发只看有没有 `<稿>`；
 * 「驳回：」开头的结论是编辑的正常判断（refused），不是流程故障。
 */
export const DRAFT_POLL_INTERVAL_MS = 60_000
export const DRAFT_POLL_MAX_ATTEMPTS = 12
/** 「要改／不过／返工」是正常流程在推进，不占 12 次上限；但最多额外 6 次，仍要有上限。 */
export const DRAFT_POLL_EXTRA_ATTEMPTS = 6
/**
 * 凭据送出之后还要等几轮才允许判死（2026-12-12 真机：审过同一秒就试发，凭据晚一步到，
 * 工作流已经判失败并通知用户）。**凭据刚送出的那一轮绝对不判死。**
 */
export const PUBLISH_PASS_GRACE_ROUNDS = 3

/**
 * 该不该催（2026-12-12 真机：催办在人家写 brief 时插进来，逼它再解释一遍）。
 * 三条同时满足才催：连续两轮零新增、距离上次够久、同一个人没催过（对象去重见 `acceptNudgeTarget`）。
 */
export function shouldNudge(input: Readonly<{
  quietRounds: number
  /** 群里最后一条是催办本身（别再催第二次）。 */
  nudgeEcho: boolean
  nudges: number
  now: number
  lastNudgeAt: number
}>): boolean {
  return input.quietRounds >= NUDGE_QUIET_ROUNDS && !input.nudgeEcho &&
    input.nudges < NUDGE_MAX_TOTAL && input.now - input.lastNudgeAt >= NUDGE_MIN_GAP_MS
}

/** 同一个对象最多催一次：宿主回的名字已经催过就不算一次新的。 */
export function acceptNudgeTarget(nudgedTargets: readonly string[], target: string | undefined): boolean {
  return target !== undefined && !nudgedTargets.includes(target)
}
/** 群里出现这些词＝在改稿（第 N 轮），不是卡住也不是没交稿。 */
const REVISION_MARKERS = ['要改', '不过', '返工', '改完再交'] as const

export function isRevisionRound(text: string): boolean {
  return REVISION_MARKERS.some((marker) => text.includes(marker))
}

export type DraftPollOutcome = Readonly<{
  draft?: string
  conclusion?: string
  refusal?: string
  /** 最后一次问回来的原文（STATE 从这里解析；没有轮询就是空串）。 */
  lastText: string
  /** 真问了几次（撞配额重问同一次不算新的一次）。 */
  attempts: number
  /** 群里有没有任何一个角色说过话：一直都没有 → 是「群里没动静」，不是取稿坏了。 */
  published?: boolean
  /** 轮询期间群里出现过「过」没有（审稿闸证据；只用于留痕，不拦结果）。 */
  reviewPassed: boolean
  /** 审稿通过（PASS:ok）——凭据后置的开关。 */
  reviewPassedOk: boolean
  /** 开工卡交齐（CARD:ok）。 */
  cardOk: boolean
  /** 交卡之前群里的发言（＝开工卡的原文来源）。 */
  cardLines: readonly string[]
  /** 开工卡里的论证 ①②③ 与心情（`CARD:ok` 之后从回文里取；卡里没写就是 null，不替它补）。 */
  cardTraces: Readonly<{ arguments: CardTraces['arguments']; assertionOnly: boolean; emotion: CardTraces['emotion'] }>
  /** 审稿结论：有没有 PASS:ok、群里的结论原文。 */
  review: Readonly<{ passed: boolean; conclusion?: string }>
  /** 第 3 次轮询仍没交卡 → 收口用。 */
  cardMissing: boolean
  /** 群里的逐条发言（每轮 CHAT 段按顺序累积；只用于留痕，不参与判断）。 */
  chat: readonly Readonly<{ round: number; at: number; lines: readonly string[] }>[]
  /** 催了几次（最多 2 次；催办不占轮询上限）。 */
  nudges: number
  publishFailure?: string
  sawSpeaker: boolean
  /** 轮询期间群里出现过几次「要改／不过／返工」：这是改稿在推进，不是卡住。 */
  revisionRounds: number
  /** 最后一条是谁说的、说了什么（20 字内）；没人说话就没有。 */
  lastSpeaker?: string
  /** 这一单的材料来自群原文还是宿主转述（2026-12-13：三态不许合成一句话）。 */
  material: GroupMaterialKind
  /** 群读结果：`ok` 有内容／`empty` 确实没交／有 kind ＝ 我们没读到（可重试）。 */
  groupRead: GroupMaterial['groupRead']
}>

export async function pollForDraft(input: Readonly<{
  /** 开场那次的回文（通常只有 KICKOFF:ok；如果它顺手带了结论也认）。 */
  initialText?: string
  requestKey?: string
  groupName?: string
  askOther: (goal: Readonly<{ botName: string; goal: string }>) => Promise<AskOtherResult>
  withDeadline: (work: Promise<AskOtherResult>) => Promise<AskOtherResult>
  waitMs: (ms: number) => Promise<void>
  intervalMs: number
  maxAttempts: number
  /** 'publish'＝等群里「已发出」（乙路自发布）；缺省按取稿。 */
  mode?: 'draft' | 'publish'
  /** 「要改／不过／返工」额外允许的次数（不占 maxAttempts）。 */
  extraAttempts: number
  quotaWaitMs: number
  overBudget: () => boolean
  now: () => number
  onPoll: (input: Readonly<{ attempt: number; outcome: 'wait' | 'draft' | 'none'; chars: number; ms: number; lastSpeaker?: string; chatLines: number; recentLines?: number; material?: GroupMaterialKind; groupRead?: GroupMaterial['groupRead'] }>) => void
  /** 看到 PASS:ok 时回调一次：工作流此时才开凭据并把它送进群。 */
  onReviewPassed?: () => Promise<void>
  /** 催办留痕（draft-nudge：第几次、成没成）。 */
  log?: (event: string, fields: Record<string, unknown>) => void
  /** 读群原文的口（2026-12-13）：有它就先读原文，宿主那一问降级成闹钟。 */
  readGroupTail?: (input: Readonly<{ ref: GroupRoomRef; limit?: number }>) => Promise<GroupTailResult>
  /** 已经回填过的群 id（有就按 id 读，不怕重名）。 */
  groupRoomId?: string
  /** 第一次读到群 id 时回填（只写一次；不卡这一单）。 */
  onGroupRoomId?: (roomId: string) => void
}>): Promise<DraftPollOutcome> {
  let conclusion = input.initialText === undefined ? undefined : parseGroupConclusion(input.initialText)
  let lastText = ''
  let attempts = 0
  let lastSpeaker: string | undefined
  let revisionRounds = 0
  let published = false
  let publishFailure: string | undefined
  let nudges = 0
  /** 群里最后一条发言（原话）：催办前交给宿主判断该催谁。 */
  let lastChatLine: string | undefined
  let reviewPassed = input.initialText === undefined ? false : reviewPassedIn(input.initialText)
  const chat: Array<Readonly<{ round: number; at: number; lines: readonly string[] }>> = []
  let reviewPassedOk = input.initialText !== undefined && parsePassOk(input.initialText)
  /** 缺单号时补发过没有：同一单只补一次。 */
  let orderIdResent = false
  let cardOk = input.initialText !== undefined && parseCardOk(input.initialText)
  let cardMissing = false
  let cardTraces: CardTraces = EMPTY_CARD_TRACES
  const cardLines: string[] = []

  const finish = (draft?: string): DraftPollOutcome => {
    const refusal = conclusion !== undefined && conclusion.startsWith('驳回：')
      ? conclusion.slice('驳回：'.length).trim()
      : ''
    return Object.freeze({
      ...(draft === undefined ? {} : { draft }),
      ...(conclusion === undefined ? {} : { conclusion }),
      ...(refusal === '' ? {} : { refusal }),
      lastText,
      attempts,
      nudges,
      reviewPassed,
      reviewPassedOk,
      cardOk,
      cardLines: Object.freeze(cardLines),
      cardTraces: cardTracesOf(cardTraces),
      review: Object.freeze({ passed: reviewPassedOk, ...(conclusion === undefined ? {} : { conclusion }) }),
      cardMissing,
      chat,
      sawSpeaker: lastSpeaker !== undefined || sawChat,
      revisionRounds,
      material,
      groupRead,
      ...(lastSpeaker === undefined ? {} : { lastSpeaker })
    })
  }

  // 没有群就没有可问的地方：直接按「没取到」返回（结论能带就带）。
  if (input.groupName === undefined) return finish()

  // 计次：普通轮询占 12 次上限；「要改／不过／返工」不占，但额外最多 6 次（总次数仍有硬顶）。
  /** 「没进展」计数：**只统计宿主明确回 WAIT 且这一轮零发言**；空答、超时、读不到都不算。 */
  let stalled = 0
  /** 期间出现过任何群里发言（含本次之前的）：出现过就不许说「群里没动静」。 */
  let sawChat = false
  /** 连续「读得到、但没有新发言」的轮数：只有它到 5 轮（≈5 分钟）才允许管理员兜底点名。 */
  let idleRounds = 0
  /** 总轮数硬顶（防止「空答不计次」把循环变成无限）。 */
  let rounds = 0
  let counted = 0
  /** 宿主一次都没答的轮数（只用于日志与「它到底读没读」的判断，不参与收口）. */
  let reservedNoReply = 0
  let extra = 0
  /** 材料三态（2026-12-13）：每一轮由「先读原文」定，宿主转述只是退路。 */
  let material: GroupMaterialKind = 'relay'
  let groupRead: GroupMaterial['groupRead'] = Object.freeze({ kind: 'shape-changed' as const, lines: 0 })
  let roomId = input.groupRoomId
  while (stalled < input.maxAttempts && rounds < input.maxAttempts * 4) {
    rounds += 1
    if (input.overBudget()) break
    await input.waitMs(input.intervalMs)
    if (input.overBudget()) break
    attempts += 1
    const begin = input.now()
    // **先读群原文**（2026-12-13）：读到了就是它，不再从宿主回话里抠 `<稿>`。
    const read = await readGroupMaterial({
      ...(input.readGroupTail === undefined ? {} : { readTail: input.readGroupTail }),
      groupName: input.groupName,
      ...(roomId === undefined ? {} : { roomId })
    })
    material = read.material
    groupRead = read.groupRead
    if (read.roomId !== undefined && roomId === undefined) {
      // 第一次读到群 id：回填一次，之后按 id 读（重名也读得对）。
      roomId = read.roomId
      input.onGroupRoomId?.(read.roomId)
    }
    if (input.mode !== 'publish' && read.material === 'group' && read.draft !== undefined) {
      lastText = read.text
      if (read.text.trim() !== '') sawChat = true
      input.onPoll({
        attempt: attempts, outcome: 'draft', chars: read.text.length, ms: input.now() - begin,
        chatLines: read.groupRead.lines, material: read.material, groupRead: read.groupRead
      })
      return finish(read.draft)
    }
    const goal = input.mode === 'publish' ? publishPollQuestion(input.groupName, idleRounds) : draftPollQuestion(input.groupName)
    let replied = await input.withDeadline(input.askOther({ botName: GROUP_HOST_BOT, goal }))
    if (!replied.ok && replied.code === 'quota-exceeded') {
      // 撞配额＝限速，不是失败：等一个窗口再问同一次，不抬限额。
      await input.waitMs(input.quotaWaitMs)
      replied = await input.withDeadline(input.askOther({ botName: GROUP_HOST_BOT, goal }))
    }
    const ms = input.now() - begin
    if (!replied.ok) {
      // **读不到 ≠ 群里没动静**：空答/超时只记日志，继续下一轮（否则两轮就把一单判死，2026-12-12 真机）。
      reservedNoReply += 1
      input.onPoll({ attempt: attempts, outcome: 'none', chars: 0, ms, chatLines: 0, material, groupRead, ...(lastSpeaker === undefined ? {} : { lastSpeaker }) })
      continue
    }
    // 回执必须一项一行；挤成一行也各取一次（真机 3:14 那行把 PUBLISHFAIL／结论／STATE／CHAT 全丢了）。
    const receipt = normalizeReceiptLines(replied.text)
    if (receipt.merged) {
      console.warn(JSON.stringify({ marker: 'receipt-merged-lines', requestKey: input.requestKey ?? '', attempt: attempts }))
    }
    if (receipt.text.includes(CONCLUSION_OPEN) && !receipt.text.includes(CONCLUSION_CLOSE)) {
      console.warn(JSON.stringify({ marker: 'conclusion-unpaired', requestKey: input.requestKey ?? '', attempt: attempts }))
    }
    lastText = receipt.text
    reviewPassed = reviewPassed || reviewPassedIn(lastText)
    if (!cardOk && parseCardOk(lastText)) {
      cardOk = true
      // 论证与心情只在人话里：按固定形状取出来（只判形状，不评价内容）；没写就存 null。
      cardTraces = parseCardTraces(lastText)
      if (cardTraces.arguments === null && cardTraces.emotion === null) {
        console.warn(JSON.stringify({ marker: 'card-incomplete', requestKey: input.requestKey ?? '', attempt: attempts }))
      }
    }
    if (!reviewPassedOk && parsePassOk(lastText)) {
      reviewPassedOk = true
      // 2026-12-12 用户定（A）：凭据拆掉，这里只记账（留痕「说过过」），不再发放任何钥匙。
      await input.onReviewPassed?.()
    }
    if (input.mode === 'publish' && !orderIdResent && /no-order|缺单号|准确单号|请给我.{0,4}号/iu.test(lastText)) {
      // 真机：开场没把单号传进群，它拿素材时刻去猜，连撞三次 no-order → 这里直接把单号送进去。
      orderIdResent = true
      const sent = await input.withDeadline(input.askOther({
        botName: GROUP_HOST_BOT,
        goal: `请把下面这句原样发到群里，只发这一句：【单号】${shortOrderFor(input.requestKey ?? '')}（就是这一单的号，调 publish_channel_post 时用它）`
      }))
      input.log?.('ask-bot-post-step', {
        requestKey: input.requestKey ?? '', step: 'order-id-resent', attempt: attempts,
        outcome: sent.ok ? 'ok' : 'failed', ...(sent.ok ? {} : { code: sent.code })
      })
    }
    if (input.mode === 'publish' && !cardOk && !sawChat && stalled >= 3) { cardMissing = true; return finish() }
    const said = parseChat(lastText)
    if (said.length === 0 && lastText.includes('CHAT') && !lastText.includes('（无）')) {
      input.log?.('ask-bot-post-step', { requestKey: input.requestKey ?? '', step: 'chat-unparsed', attempt: attempts })
    }
    // 同一人连续两次交相同内容（前 30 字相同）＝被 @ 了两次。只留证据，不拦。
    let prevSpeaker: string | undefined
    let prevHead: string | undefined
    for (const line of said) {
      const [who, ...rest] = line.split(' · ')
      const head = rest.join(' · ').slice(0, 30)
      if (who === prevSpeaker && head === prevHead) {
        console.warn(JSON.stringify({ marker: 'duplicate-handoff', requestKey: input.requestKey ?? '', speaker: who, attempt: attempts }))
      }
      prevSpeaker = who; prevHead = head
    }
    if (said.some((line) => /申猴|重点舆情|你自己说了算|据 ChainCatcher/u.test(line))) {
      console.warn(JSON.stringify({ marker: 'brief-overreach', requestKey: input.requestKey ?? '', attempt: attempts }))
    }
    if (!cardOk) cardLines.push(...said)
    if (said.length > 0) {
      sawChat = true
      idleRounds = 0
      chat.push(Object.freeze({ round: attempts, at: input.now(), lines: Object.freeze(said) }))
      const unverified = findUnverifiedHandovers(said)
      if (unverified.length > 0) {
        // 管理员编进度比不推进更糟：说「已交」却不带原文引用，只留证据、不拦。
        input.log?.('ask-bot-post-step', { requestKey: input.requestKey ?? '', step: 'unverified-handover', attempt: attempts, lines: unverified.length })
      }
      lastChatLine = said.at(-1)
    } else {
      idleRounds += 1
    }
    // 群里有发言、宿主却说「暂无其他回应」→ 读群失准，只留证据，不判死。
    if (said.length > 0 && /暂无(其他)?回应|没有(其他)?回应|还没人说话/u.test(lastText)) {
      console.warn(JSON.stringify({ marker: 'host-blind', requestKey: input.requestKey ?? '', attempt: attempts, chatLines: said.length }))
    }
    lastSpeaker = parseLastSpeaker(lastText) ?? lastSpeaker
    conclusion = parseGroupConclusion(lastText) ?? conclusion
    if (input.mode === 'publish') {
      if (parsePublished(lastText)) {
        input.onPoll({ attempt: attempts, outcome: 'draft', chars: lastText.length, ms, chatLines: said.length, material, groupRead, ...(lastSpeaker === undefined ? {} : { lastSpeaker }) })
        return Object.freeze({ ...finish(), published: true })
      }
      const failed = parsePublishFailure(lastText)
      if (failed !== undefined) {
        input.onPoll({ attempt: attempts, outcome: 'none', chars: lastText.length, ms, chatLines: said.length, material, groupRead, ...(lastSpeaker === undefined ? {} : { lastSpeaker }) })
        // 判死改纯观察：PUBLISHFAIL 只记账，不中途判死；唯一收口是硬超时（整单预算）。
        console.warn(JSON.stringify({ marker: 'publish-failed-recorded', requestKey: input.requestKey ?? '', attempt: attempts, reason: failed }))
      }
    }
    const draft = parseFetchedDraft(lastText)
    if (draft !== undefined) {
      input.onPoll({ attempt: attempts, outcome: 'draft', chars: lastText.length, ms, chatLines: said.length, material, groupRead, ...(lastSpeaker === undefined ? {} : { lastSpeaker }) })
      return finish(draft)
    }
    // 改稿在推进：不占次数上限（最多额外 6 次；用完之后就按普通轮询计）。
    const explicitWait = lastText.trim().toUpperCase().startsWith(DRAFT_POLL_WAIT_TOKEN) && said.length === 0
    if (isRevisionRound(lastText) && extra < input.extraAttempts) {
      revisionRounds += 1
      extra += 1
    } else if (explicitWait) {
      // 只有「明确 WAIT + 这一轮一条发言都没有」才算一次无进展；其余一律只继续轮询。
      stalled += 1
      counted = stalled
    }
    input.onPoll({
      attempt: attempts,
      outcome: lastText.trim().toUpperCase() === DRAFT_POLL_WAIT_TOKEN ? 'wait' : 'none',
      chars: lastText.length, ms, chatLines: said.length, material, groupRead, recentLines: said.length,
      ...(lastSpeaker === undefined ? {} : { lastSpeaker })
    })
  }
  return finish()
}

/** 自发布没等到「已发出」时给读者的一句（主文件只留一行）。 */
export function selfPublishMissingText(fetched: DraftPollOutcome): string {
  if (!fetched.sawSpeaker) return `群里没有动静，可能是 @ 没生效（${fetched.attempts} 次问下来一个角色都没发言）`
  if (fetched.revisionRounds > 0) return `还在改稿（第 ${fetched.revisionRounds} 轮），没等到定稿`
  if (fetched.nudges >= 2) return '催了两次没人动，群里还是没动静'
  return '群里还没说「已发出」——工作流不补发'
}

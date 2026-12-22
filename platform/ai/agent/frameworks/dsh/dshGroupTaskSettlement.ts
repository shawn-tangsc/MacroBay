/**
 * 群任务运行时的「结算」判定与文案（2026-12-13 真机）。
 *
 * 为什么单独放：运行时只管机制（建群、点名、等、催、收口），「这一单算不算做完」是业务的判断，
 * 从运行时抽出来以后，运行时不再自己编「还没结算」的话术，也不再超过 500 行门禁。
 *
 * 真机现场：21:32 手机推「卡在 写手（第 2 棒：没交稿）」判失败，21:33 写手还在按审稿意见改稿，
 * 21:34 稿其实成了——根因就是运行时按「每个成员说过一次」就收口，而这条线是 审→打回→改→再审 的多轮。
 */
import { CHIEF_NAME } from '@platform/ai/agent/roles/platformRoleNames.ts'
import type { GroupTaskDeps, GroupTaskFinish, GroupTaskLedger, GroupTaskRecordRevision, GroupTaskRun } from './dshGroupTaskRuntime.ts'
import type { GroupTaskMonitor } from './dshGroupTaskMonitor.ts'

/** 还没开跑就失败（成员解析不到 / 步骤表不对）：如实回一句，不建群、不留痕、不带 cursor。 */
export function notStartedRunOf(workflow: GroupTaskRun['workflow'], roomName: string, detail: string): GroupTaskRun {
  return Object.freeze({
    workKey: '', workflow, roomId: '', roomName, steps: Object.freeze([]),
    ok: false, detail, seconds: 0, nudges: 0, redos: 0, stuckAt: null
  })
}

/** 业务判「结算了吗」；没实现 `settled` 的线仍按旧口径（每人说过一次即完成）。 */
export function settlementOf(ledger: GroupTaskLedger, run: GroupTaskRun): Readonly<{ settled: boolean; reason?: string; redo?: number; giveUp?: boolean }> {
  return ledger.settled?.(run) ?? { settled: true }
}

/**
 * 没人开口时运行时该做什么（机制，不含业务判断）：
 * - 业务说认输（`giveUp` + `reason`）→ 按业务给的理由收口；
 * - 通用静默到上限 → 按机制收口，话术只用中文步骤名（不排「第 N 棒」）；
 * - 其余 → 继续等（运行时不催，守护由通用那条线巡检）。
 */
export type WaitingDecision =
  | Readonly<{ kind: 'continue' }>
  | Readonly<{ kind: 'close'; detail: string }>

export function waitingDecisionOf(input: Readonly<{
  who: string
  /** 当前该动的那一步的中文名（业务从交付说明派生，运行时只搬）。 */
  step: string
  quietMs: number
  stallMs: number
  /** 群里有人正在写（room-progress 的 speaking）：有人写就不判停，只继续等。 */
  speaking?: boolean
  giveUpReason?: string
}>): WaitingDecision {
  const who = input.who === '' ? '收尾' : input.who
  const step = input.step === '' ? '这一步' : input.step
  // 有人在写就不判停（用户 2026-12-14：正在改稿不是卡住）；业务认输才收口。
  if (input.giveUpReason !== undefined) return { kind: 'close', detail: input.giveUpReason }
  if (input.speaking === true) return { kind: 'continue' }
  if (input.quietMs >= input.stallMs) {
    const minutes = Math.max(1, Math.round(input.quietMs / 60_000))
    // 原因先说（静默多久、这一步没交），人放括号里（用户 2026-12-14：「卡在 X」不是原因）。
    const what = step === '收尾' ? '剩下的没人接着交' : `${step}还没交`
    return { kind: 'close', detail: `静默 ${String(minutes)} 分钟没人接着交，${what}（等的是 ${who}）` }
  }
  return { kind: 'continue' }
}

/**
 * 「谁正在写」——宿主 `room-progress` 的 `speaking` 一直有，我们过去没用它。
 * 认人同一条口径：先按 botId 查名字，再按完整显示名比对；认不出的**丢掉**（不编是谁）。
 */
export function speakingNamesOf(
  speaking: readonly string[],
  nameById: ReadonlyMap<string, string>,
  order: readonly string[]
): readonly string[] {
  const out: string[] = []
  for (const raw of speaking) {
    const text = raw.trim()
    if (text === '') continue
    const name = nameById.get(text) ?? (order.includes(text) ? text : '')
    if (name !== '' && !out.includes(name)) out.push(name)
  }
  return out
}

/**
 * 中间版本那一句：「还在跑 · 第 N 轮 · <谁> 正在写 · 已 N 分钟」。
 * 总时长只是**说明**，不是判死条件（用户 2026-12-14：群里还在写，10 分钟到点就报超时是错的）。
 */
export function runningDetailOf(round: number, speaking: readonly string[], elapsedSeconds?: number): string {
  const who = speaking.length === 0 ? '' : `${speaking.join('、')} 正在写`
  const elapsed = elapsedSeconds === undefined || elapsedSeconds < 60
    ? ''
    : `已 ${String(Math.max(1, Math.round(elapsedSeconds / 60)))} 分钟`
  return [`还在跑 · 第 ${String(Math.max(1, round))} 轮`, who, elapsed].filter((part) => part !== '').join(' · ')
}

/**
 * 真判「停了」那一条（用户 2026-12-14）：多久没有新消息 + 为什么没结算 + 最后一句是谁说的。
 * 只有**没人写、也没新消息**到上限才用这一句；有人写的一律继续等。
 */
export function stalledFailureOf(input: Readonly<{ reason: string; minutes: number; lastSpeaker: string }>): string {
  const last = input.lastSpeaker.trim() === '' ? '最后一句没人认得出是谁' : `最后一句是 ${input.lastSpeaker}`
  return `${String(Math.max(1, Math.round(input.minutes)))} 分钟没有新消息，还没结算：${input.reason}（${last}）`
}

/**
 * 一直没结算就到点判失败时那句话：写清「为什么没结算」与卡在谁（末棒）。
 * 认不出卡点是不许编的——调用方给的 `reason` 就是业务原话，这里只拼位置。
 */
export function unsettledFailureOf(reason: string, order: readonly string[]): Readonly<{
  detail: string
  stuckAt: Readonly<{ who: string; step: string }>
}> {
  // 不写「第 N 棒」（用户 2026-12-14：棒次是我自己造的概念，平台按它算必然错）；只写卡在谁。
  const who = order.at(-1) ?? ''
  return { detail: `还没结算：${reason}（卡在 ${who}）`, stuckAt: { who, step: '未结算' } }
}

/**
 * 看门狗下一步（2026-12-13 用户：卡住不许当常态，只有「真催不动」才判卡住）。
 *
 * 到点没人开口时按已催次数决定：继续催 → 催满 3 次转管理员一次 → 再催满 3 次才判卡住。
 * 判卡住的理由写全：谁 · 哪一步 · 催了几次 · 它最后一次说了什么。
 */
export type WatchdogAction =
  | Readonly<{ kind: 'nudge'; nudges: number; text: string }>
  | Readonly<{ kind: 'escalate'; nudges: number; text: string }>
  | Readonly<{ kind: 'stuck'; nudges: number; detail: string }>

/**
 * 看门狗（用户 2026-12-14 要求恢复 bd8c19089 那版）：
 *
 * ```
 * 到点没进展      → 催这一步该交的人：「@X 还在等你这一棒，做完交一声。」
 * 催满 maxNudges  → 转管理员一次：群里 @ 主理人「去问一下 X：这一棒还没交（已催 N 次），别代它做」
 * 再催满一轮      → 判卡住（detail 写催了几次 + 它最后一次说了什么）
 * 有人交/有进展    → 计数清零、escalated 复位（由调用方负责）
 * ```
 * 「转管理员」= **在群里 @ 主理人**，让它接着分配安排；不是给它的会话单独发消息。
 * 名字用 `CHIEF_NAME`（应用内主理人），不写死旧名。
 */
export function watchdogActionOf(input: Readonly<{
  who: string
  stepLabel: string
  lastSaid: string
  nudges: number
  escalated: boolean
  maxNudges: number
}>): WatchdogAction {
  const { who, stepLabel, lastSaid, maxNudges, nudges, escalated } = input
  void escalated
  /**
   * **循环，不是只跑几轮**（用户 2026-12-14：「理论上，看门狗是能一直推进下去的」）：
   * ```
   * 催 1、2、3 次 → 转管理员一次 → 催 4、5、6 次 → 再转一次 → ……一直推下去
   * ```
   * 不再有「催满 N 次就判卡住」的计数上限；判失败只在
   * 「转给主理人都发不出去」或「群里没有可叫的人」这两种真事实下发生（由运行时判定）。
   */
  if (nudges > 0 && nudges % maxNudges === 0) {
    return {
      kind: 'escalate',
      nudges: nudges + 1,
      text: `@${CHIEF_NAME} 去问一下 ${who}：${stepLabel} 这一棒还没交（已催 ${String(nudges)} 次），别代它做。`
    }
  }
  const round = Math.floor(nudges / maxNudges) + 1
  return {
    kind: 'nudge',
    nudges: nudges + 1,
    text: nudges === 0
      ? `@${who} 还在等你这一棒，做完交一声。`
      : `@${who} ${stepLabel} 还没交（第 ${String(round)} 轮第 ${String(nudges % maxNudges + 1)} 次催），做完交一声。`
  }
  void lastSaid
}

export type StallReport =
  | Readonly<{ kind: 'report'; nudges: number; text: string }>
  | Readonly<{ kind: 'stuck'; nudges: number; detail: string }>

/**
 * 超时之后平台该说什么（用户 2026-12-14：「你在乱指挥，应该让主理人根据上下文指挥」）。
 *
 * 平台**不再**指定催谁、不再排「第 N 棒」——它没有上下文，替后台算人头必然催错
 * （00:12 那单：实际写手是现场临时点的，平台却一直 @ 表上那位）。
 * 这里只把可核的上下文交给主理人：最近谁说了什么、停了多久、群名是什么；
 * 催不催、催谁、要不要按结单收口，由它看完上下文自己决定。
 * 次数用尽才是真「卡住」——那时也只说卡了多久，不点名谁。
 */
export function stallReportOf(input: Readonly<{
  roomName: string
  nudges: number
  maxNudges: number
  /** 最近几条群消息（说话人 + 原文，已截断）；平台只搬上下文，不下结论。 */
  recent: readonly string[]
  lastSpeaker: string
  lastSaidAt: number
  now: number
}>): StallReport {
  const minutes = Math.max(1, Math.round(Math.max(0, input.now - input.lastSaidAt) / 60_000))
  const who = input.lastSpeaker === '' ? '还没人说话' : input.lastSpeaker
  if (input.nudges >= input.maxNudges) {
    return {
      kind: 'stuck',
      nudges: input.nudges,
      detail: `卡住：这一单停了 ${String(minutes)} 分钟，已交给主理人处置（平台不替它指定谁该干活）。`
    }
  }
  const text = [
    `@${CHIEF_NAME} 这一单停住了：最近一句是 ${who} 说的（${String(minutes)} 分钟前），群名「${input.roomName}」。`,
    ...(input.recent.length === 0 ? [] : ['最近几条：', ...input.recent.map((line) => `· ${line}`)]),
    '你看一下上下文，该催就催、该催谁就催谁；已经结单就直接按结单收口。'
  ].join('\n')
  return { kind: 'report', nudges: input.nudges + 1, text }
}

/**
 * 从一句群消息里取「被 @ 的那个人」（用户 2026-12-14：现场临时指派时，谁被 @ 谁就是这一棒的交付人）。
 * 名字形如「墨鳞 · 深度」：允许中间有「 · 」；取不到就是空串——不猜。
 */
export function mentionTargetOf(text: string): string {
  const matched = /@([^\s@，。；：、,;:!?！？]{1,24}(?:\s[·・]\s[^\s@，。；：、,;:!?！？]{1,24})?)/u.exec(text)
  return matched?.[1]?.trim() ?? ''
}

/**
 * 任务卡校验（用户 2026-12-14：任务卡只剩四样；只有成员名单、没有交付要求 → 报错不静默跑）。
 * 返回 null＝合规；返回字符串＝不合规的原因（运行时原样当 detail 回，不二次加工）。
 */
export function taskCardIssueOf(workflow: Readonly<{
  deliverables?: readonly string[]
  each?: Readonly<Record<string, string>>
  steps?: readonly unknown[]
}>): string | null {
  const count = (workflow.deliverables ?? []).length + Object.keys(workflow.each ?? {}).length + (workflow.steps ?? []).length
  return count === 0 ? '任务卡不合规：缺交付要求（写清交什么、什么样算交到）' : null
}

/**
 * 执行一次「业务收口」（`finish` 之后唯一的动作）：写终态 + 按业务给的内容推一次。
 * 幂等由调用方保证（收口即 return，同一单不会执行第二次）。
 * 运行时**不拼任何文案**：detail 与 push 都由业务在 `ledger.finish(run)` 里给。
 */
export async function finishWithOf(input: Readonly<{
  run: GroupTaskRun
  finish: GroupTaskFinish
  ledger: GroupTaskLedger
  push?: GroupTaskDeps['push']
  record: (run: GroupTaskRun, revision: GroupTaskRecordRevision) => void
  revision: number
  /** 收口时那一版监看块（state=settled）：终态一写，监看不再升级（用户 2026-12-14）。 */
  monitor?: GroupTaskMonitor
  log?: (event: string, fields?: Record<string, unknown>) => void
}>): Promise<GroupTaskRun> {
  const run: GroupTaskRun = Object.freeze({
    ...input.run,
    ok: input.finish.status === 'succeeded',
    detail: input.finish.detail
  })
  try {
    await input.push?.({ finish: input.finish, run })
  } catch (error) {
    // 推送失败不改写业务结论（「推送是记录的附加物」），但要留痕。
    input.log?.('group-task-finish-push-failed', { message: error instanceof Error ? error.message : String(error) })
  }
  input.record(run, {
    revision: input.revision,
    status: input.finish.status,
    actorKey: input.ledger.actorKeyOf(run),
    object: input.ledger.objectOf(run),
    summary: input.finish.detail,
    ...(input.monitor === undefined ? {} : { monitor: input.monitor })
  })
  return run
}

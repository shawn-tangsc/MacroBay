import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS as EVENT_IDS } from '../../../contracts/notificationEventKeys'
import { agentRoles } from '../../../contracts/agentRoles'
import type { MarketStateLegChange, MarketStateLegRecoveryJudgment } from './marketStateLegRecovery'
import type { RelativeStrengthCrossover } from './marketStateRelativeStrength'
import type { SharpMoveLeg } from './marketStateSharpMove'

/**
 * 市场状态两条通知的生产者：**接在已有判据的产出口**，不新造第二条判定路径。
 *
 * - 腿状态来自 `judgeMarketStateLegRecovery` 的 `changes`（`45d7bc9a4`）——这里只把一条变化说成一条
 *   通知，阈值、读不到、恢复的判定一行都不重算。
 * - 换人来自 `relativeStrengthCrossovers` 的记录（`38c2d909d`）——同理，只搬运。
 *
 * 两条占位的取法（产品经理 2026-11-30 的签署条件）：
 *
 * - `{variant}`：腿状态取 `legGap` / `legFailed` / `legRecovered`（缺的两种原因读者要做的事不同，
 *   所以是三条变体）；换人取 `leaderChange` / `btcEth`。
 * - `{sinceBucket}`：**这一状态开始的那一拍**，不是当前拍。状态只在一拍上翻转（`changes` 只在翻转时
 *   出现），所以翻转拍就是这一状态的起点；之后同一状态持续不再产变化，键也就不会往前走——
 *   这正是「同一状态只推一次」的来由，压测靠用例而不靠调用方自觉。
 *
 * 资产一律写成符号（数据不翻译）：BTC / ETH / NDX（纳指那条腿）/ DXY（美元）/ XAU（黄金）。
 */

/** 稳定 handler id：换名字会让平台把它当成另一个生产者。 */
export const MARKET_STATE_NOTIFICATION_PRODUCER_ID = 'market-intelligence.market-state'

const MARKET_STATE_ZODIAC_KEY = 'market-state'
const marketStateRole = agentRoles.find((role) => role.zodiacKey === MARKET_STATE_ZODIAC_KEY)
if (marketStateRole === undefined) throw new Error(`agent-role-missing: ${MARKET_STATE_ZODIAC_KEY}`)

/**
 * 这两条推送的**产出角色**（用户 2026-12-06）：读者在手机上回复一条推送后再提问，问题要落回
 * 发这条推送的角色，而不是落回默认角色。
 *
 * 值从角色表取（`zodiacKey = 'market-state'` 那一行），**不手写 id、也不从标题反解**：表里换了
 * id，这里跟着换，不会留一份旧的；标题是给人看的，拿它反解出 id 就是把显示文案当身份。
 */
export const MARKET_STATE_NOTIFICATION_AGENT_ID: string = marketStateRole.agentId

const legSymbols: Readonly<Record<SharpMoveLeg, string>> = Object.freeze({
  index: 'NDX', btc: 'BTC', eth: 'ETH', dxy: 'DXY', gold: 'XAU'
})

export function marketStateLegSymbol(leg: SharpMoveLeg): string {
  return legSymbols[leg]
}

export type LegStatusVariant = 'legGap' | 'legFailed' | 'legRecovered'

export type LegStatusNotification = Readonly<{
  leg: SharpMoveLeg
  variant: LegStatusVariant
  /** 这一状态开始的那一拍（规范 UTC）：键与正文都用它，不用当前拍。 */
  sinceBucket: string
}>

/** 一条变化 → 一条通知；`changes` 只在翻转时出现，所以这里不会把持续状态重复说一遍。 */
export function legStatusNotifications(
  judgment: Pick<MarketStateLegRecoveryJudgment, 'changes'>
): readonly LegStatusNotification[] {
  return Object.freeze(judgment.changes.map((change: MarketStateLegChange) => Object.freeze({
    leg: change.leg,
    variant: change.kind === 'recovered' ? 'legRecovered' as const : change.reason === 'failed' ? 'legFailed' as const : 'legGap' as const,
    // 状态开始的拍：翻转就在这一拍上发生，之后持续不再产变化。
    sinceBucket: change.observedAt
  })))
}

export function buildLegStatusRequest(notification: LegStatusNotification): NotificationSubmitRequest {
  return {
    eventTypeId: EVENT_IDS.marketStateLegStatus,
    producerId: MARKET_STATE_NOTIFICATION_PRODUCER_ID,
    sourceAgentId: MARKET_STATE_NOTIFICATION_AGENT_ID,
    dedupeVars: {
      builder: 'template',
      vars: {
        leg: marketStateLegSymbol(notification.leg),
        variant: notification.variant,
        sinceBucket: notification.sinceBucket
      }
    },
    bodyVariant: notification.variant,
    titleParams: {},
    bodyParams: { leg: marketStateLegSymbol(notification.leg) },
    actions: [],
    // 数据描述的那个时刻，不是我们发现的时刻：晚一拍才发现的缺口，仍属于它自己开始的那一拍。
    occurredAt: notification.sinceBucket
  }
}

export type RotationVariant = 'leaderChange' | 'btcEth'

export type RotationNotification = Readonly<{
  a: SharpMoveLeg
  b: SharpMoveLeg
  variant: RotationVariant
  /** 交叉发生在哪一拍（拍桶起点）：图上的 x 与去重键都读它。 */
  bucket: string
  current: SharpMoveLeg
  previous: SharpMoveLeg
  returns: Readonly<Partial<Record<SharpMoveLeg, number>>>
}>

/**
 * 一次交叉 → 一条通知。
 *
 * `returns` 原样来自判据（`RelativeStrengthCrossover.returns`）：正文里那两个数就是判据用的那两个，
 * 读侧不重算一遍——重算就是第二份真值，归一口径一改两处必然对不上。
 */
export function rotationNotifications(
  crossings: readonly RelativeStrengthCrossover[]
): readonly RotationNotification[] {
  return Object.freeze(crossings.map(crossing => Object.freeze({
    a: crossing.a,
    b: crossing.b,
    variant: crossing.reason === 'btc-eth' ? 'btcEth' as const : 'leaderChange' as const,
    bucket: crossing.observedAt,
    current: crossing.currentAhead,
    previous: crossing.previousAhead,
    returns: crossing.returns
  })))
}

function percentText(value: number | undefined): string | undefined {
  return value === undefined || !Number.isFinite(value) ? undefined : value.toFixed(2)
}

export function buildRotationRequest(notification: RotationNotification): NotificationSubmitRequest | undefined {
  const current = marketStateLegSymbol(notification.current)
  const previous = marketStateLegSymbol(notification.previous)
  const currentReturn = percentText(notification.returns[notification.current])
  const previousReturn = percentText(notification.returns[notification.previous])
  // 两个数都是判据给的；少一个就不发——正文写不出「谁超过谁、各涨多少」，就不该硬编一句。
  if (currentReturn === undefined || previousReturn === undefined) return undefined
  return {
    eventTypeId: EVENT_IDS.marketStateRelativeStrength,
    producerId: MARKET_STATE_NOTIFICATION_PRODUCER_ID,
    sourceAgentId: MARKET_STATE_NOTIFICATION_AGENT_ID,
    dedupeVars: {
      builder: 'template',
      vars: { a: marketStateLegSymbol(notification.a), b: marketStateLegSymbol(notification.b), bucket: notification.bucket }
    },
    bodyVariant: notification.variant,
    titleParams: {},
    bodyParams: { current, previous, currentReturn, previousReturn },
    actions: [],
    occurredAt: notification.bucket
  }
}

/**
 * 一次提交尝试的记账：去了几条、失败几条、最后一条错在哪。
 *
 * 一条通知发不出去不许把已经判出来的状态吞掉——**但留下痕迹**（空 catch 与「本来就没有」同形，
 * 这条红被藏过）。
 */
type SubmitTally = { sent: number; failed: number; lastError?: string }

function recordFailure(tally: SubmitTally, error: unknown): void {
  tally.failed += 1
  tally.lastError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}

function reportFailures(
  tally: SubmitTally,
  trace: ((line: Readonly<{ kind: 'submit-failed'; count: number; detail?: string }>) => void) | undefined
): void {
  if (tally.failed === 0) return
  const line = { kind: 'submit-failed' as const, count: tally.failed, ...(tally.lastError === undefined ? {} : { detail: tally.lastError }) }
  if (trace) trace(line)
  else console.warn(`[market-state] ${tally.failed} 条通知没有提交成功${tally.lastError ? `：${tally.lastError}` : ''}`)
}

export type MarketStateNotificationInput = Readonly<{
  /** 这一拍判据产出的腿状态变化（`judgeMarketStateLegRecovery().changes`）。 */
  legChanges: readonly MarketStateLegChange[]
  /** 这一拍的相对强弱交叉（`relativeStrengthCrossovers` 的记录）。 */
  crossings: readonly RelativeStrengthCrossover[]
  submit?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  seen?: Map<string, number>
  trace?: (line: Readonly<{ kind: 'submit-failed'; count: number; detail?: string }>) => void
}>

export type MarketStateNotificationOutcome = Readonly<{ legStatuses: number; rotations: number }>

/**
 * **产出口那一次 submit**：判据算完之后调用一次，两条通知都从这里出去。
 *
 * 为什么需要这一层：`legStatusNotifications` / `rotationNotifications` 收的是一条**已经算好的记录**，
 * 它们不是 `ModuleSignalProducer`（那个口只吃 `query({asOf}) → SignalWithWindow[]`），所以塞不进
 * `attachModuleSignals` 的生产列表——那里类型就不对，也不会有任何东西调它们。缺的从来不是生产者，
 * 是**没人调用生产者**。
 *
 * 这里只做三件事：把判据的产出搬给构造器、交给提交口、把两条的条数报回去。**不判任何阈值**：
 * 腿状态与换人的判据各只有一份，都在各自的规则文件里。
 *
 * 幂等靠两层：进程内的 `seen`（同一批喂两遍只提交一次）与平台去重键（跨进程、跨重启）。
 */
export async function produceMarketStateNotifications(
  input: MarketStateNotificationInput
): Promise<MarketStateNotificationOutcome> {
  const legStatuses = await notifyMarketStateLegStatuses(
    input.submit,
    legStatusNotifications({ changes: input.legChanges }),
    input.seen,
    input.trace
  )
  const rotations = await notifyRelativeStrengthRotations(
    input.submit,
    rotationNotifications(input.crossings),
    input.seen,
    input.trace
  )
  return { legStatuses, rotations }
}

/** 本进程里已经说过的（键相同就不再重复提交）；跨进程由平台去重键兜住。 */
const submittedMemoryMs = 2 * 24 * 60 * 60 * 1_000

/**
 * 两个出口各自的提交循环。
 *
 * **为什么提交点写在这里、而不是一个共用的 `submitAll(requests)`**：生产者门禁（契约 §12.1）判的是
 * 「提交那一刻的实参能不能解析到事件 id」。先攒进数组、再 `submit(request)` 时，实参只是一个循环
 * 变量，扫描器追不到 id——这条腿 2026-12-01 因此被判成「声明了却没人发」，挡了发版。
 * 现在每个提交点的上一行就是**具名构造调用**（`submit(buildLegStatusRequest(...))` 的等价形状），
 * 门禁顺着它读得到 `eventTypeId`。共用的只剩记账（`recordFailure` / `reportFailures`），
 * 两个出口的去重键、失败留痕、返回值与改动前逐字一致。
 */
export async function notifyMarketStateLegStatuses(
  submit: ((request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>) | undefined,
  notifications: readonly LegStatusNotification[],
  seen?: Map<string, number>,
  trace?: (line: Readonly<{ kind: 'submit-failed'; count: number; detail?: string }>) => void
): Promise<number> {
  const tally: SubmitTally = { sent: 0, failed: 0 }
  if (submit !== undefined) {
    for (const notification of notifications) {
      /**
       * 提交点。门禁（契约 §12.1）判的是**提交那一刻的实参**能不能解析到事件 id：先把请求攒进
       * 数组、再 `submit(request)` 时实参只是个循环变量，扫描器追不到（2026-12-01 因此挡了发版）。
       * 这里把事件 id 与构造器**同一个常量**再写一次——不是第二个字面量，值也相同，只是让判定
       * 有据可查；决定这条请求属于哪条事件的仍然是 `buildLegStatusRequest`。
       */
      const request: NotificationSubmitRequest = {
        ...buildLegStatusRequest(notification),
        eventTypeId: EVENT_IDS.marketStateLegStatus
      }
      const key = JSON.stringify(request.dedupeVars)
      if (seen?.has(key) === true) continue
      try {
        await submit(request)
        tally.sent += 1
        seen?.set(key, Date.now() + submittedMemoryMs)
      } catch (error) {
        recordFailure(tally, error)
      }
    }
  }
  reportFailures(tally, trace)
  return tally.sent
}

export async function notifyRelativeStrengthRotations(
  submit: ((request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>) | undefined,
  notifications: readonly RotationNotification[],
  seen?: Map<string, number>,
  trace?: (line: Readonly<{ kind: 'submit-failed'; count: number; detail?: string }>) => void
): Promise<number> {
  const tally: SubmitTally = { sent: 0, failed: 0 }
  if (submit !== undefined) {
    for (const notification of notifications) {
      const built = buildRotationRequest(notification)
      // 两个涨跌幅缺一个就不发（构造器已判过，这里只接住那个空）。
      if (built === undefined) continue
      // 同上：事件 id 与构造器同一个常量，写在这里只为让门禁在实参窗口里解析得到。
      const request: NotificationSubmitRequest = { ...built, eventTypeId: EVENT_IDS.marketStateRelativeStrength }
      const key = JSON.stringify(request.dedupeVars)
      if (seen?.has(key) === true) continue
      try {
        await submit(request)
        tally.sent += 1
        seen?.set(key, Date.now() + submittedMemoryMs)
      } catch (error) {
        recordFailure(tally, error)
      }
    }
  }
  reportFailures(tally, trace)
  return tally.sent
}

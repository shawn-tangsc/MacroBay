import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import { signalAssetSymbol } from '@platform/notifications/contracts/signalNotificationCopy'
import type { ModuleSignal } from '@capabilities/shared-contracts'
import { fundingSignFlipSignalsFromHistory } from '../analysis/fundingSignFlipSignals'
import type { FundingRateHistoryResult } from '../contracts/fundingRateHistoryContracts'
import { DERIVATIVES_PRODUCT_ID, derivativesJobId } from '../contracts/derivativesIdentity'
import { renderFundingSignFlipSentence } from '../i18n/fundingSignFlipNotificationSentences'
import { markConfirmSignalRendered } from '../i18n/confirmSignalCopy'
import { withDogSignalBadge } from '../i18n/dogSignalTitle'

/**
 * 费率符号反转这条腿的通知出站：规则命中一次，就对读者说一次。
 *
 * 与持仓那条同形（采集完再出站、不另叫分析），但有一条**故意不同**的硬约束：
 *
 * - **新鲜度固定 30 分钟，不许照抄 `2×桶`**。持仓的桶是 15 分钟，两倍就是 30 分钟；费率的桶是
 *   8 小时，照抄会变 16 小时，而通知的合并窗只有 2 小时——同一结算点在窗关掉后会再落一条**新记录**，
 *   读者每 2 小时收一遍同一件事。30 分钟也必须在合并窗之内，这条不变式写在用例里。
 * - 一个结算点只可能有一种符号，所以**方向不进去重键**：键只带模块/规则/资产/节奏。
 *
 * 读不到与「没有翻转」是两件事：前者这一轮不发（并留一条 `MI_SIGNAL_READ_FAILED`），后者本来就没话说。
 */
const FUNDING_PRODUCER_ID = derivativesJobId('collectSource')
/** 模块信号共享事件（声明在产品登记表）；此处只用能力身份拼出的值。 */
const SIGNAL_TRIGGERED_EVENT_ID = `${DERIVATIVES_PRODUCT_ID}.signal.triggered` as const
const SIGNAL_READ_SOURCE_ID = 'binance-futures-positioning'

export const fundingSignalNotificationPolicy = Object.freeze({
  /** 固定的短窗：只推「刚结算」的那一次，不推旧闻。 */
  freshnessMs: 30 * 60 * 1_000
})

/** 这一轮值得推的信号：读到了、说得清是哪个资产、而且就是刚过去的那个结算点。 */
export function selectFundingSignFlipNotificationCandidates(
  signals: readonly ModuleSignal[],
  asOf: string
): readonly ModuleSignal[] {
  const asOfMs = Date.parse(asOf)
  if (!Number.isFinite(asOfMs)) return Object.freeze([])
  return Object.freeze(signals.filter((signal) => {
    if (signal.readiness !== 'available' || signal.asset === null) return false
    const observedMs = Date.parse(signal.observedAt)
    if (!Number.isFinite(observedMs)) return false
    const ageMs = asOfMs - observedMs
    return ageMs >= 0 && ageMs <= fundingSignalNotificationPolicy.freshnessMs
  }))
}

/**
 * 一条信号 → 一次提交。句子在这里拼（契约 v2.56），平台只按读者语言挑一份。
 *
 * 读数取自信号自己的 `values`：方向用规则给的 `turnedSign`，不与读数符号各判一次（渲染函数会核对两者）。
 */
export function buildFundingSignFlipNotificationRequest(
  signal: ModuleSignal,
  timeZone: string
): NotificationSubmitRequest | undefined {
  if (signal.asset === null || signal.readiness !== 'available') return undefined
  const ratePct = signal.values.ratePct
  const previousRatePct = signal.values.previousRatePct
  const turnedSign = signal.values.turnedSign
  if (!Number.isFinite(ratePct) || !Number.isFinite(previousRatePct)) return undefined
  if (turnedSign !== 1 && turnedSign !== -1) return undefined
  const rendered = renderFundingSignFlipSentence({
    asset: signalAssetSymbol(signal.asset),
    ratePct,
    previousRatePct,
    turnedSign,
    // 身份是吸附后的边界；报送的毫秒只存在于历史行里。
    settledAt: signal.observedAt,
    timeZone
  })
  if (rendered === undefined) return undefined

  return {
    eventTypeId: SIGNAL_TRIGGERED_EVENT_ID,
    // 同 ETF：角色表没有 `funding-rate` 同名键，不传 `sourceAgentId`，不编角色。
    producerId: FUNDING_PRODUCER_ID,
    signalSeverity: signal.severity,
    // 日内键里不带任何时间（契约 v2.43 §7.4），也不带方向：一个结算点只有一种符号。
    dedupeVars: {
      builder: 'moduleSignal' as const,
      moduleId: 'funding-rate',
      ruleId: 'funding-sign-flip',
      asset: signal.asset,
      cadence: 'intraday' as const
    },
    rendered: withDogSignalBadge(markConfirmSignalRendered(rendered)),
    actions: [] as const,
    occurredAt: signal.observedAt
  }
}

export function createFundingSignFlipNotifier(deps: Readonly<{
  submit?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  readHistory: (input: Readonly<{ asOf: string }>) => Promise<FundingRateHistoryResult>
  /** 读者时区：结算时刻按它显示。 */
  timeZone: () => string
  now?: () => string
}>) {
  return async function notifyFundingSignFlipSignals(): Promise<readonly NotificationSubmitOutcome[]> {
    const asOf = (deps.now ?? (() => new Date().toISOString()))()
    const reading = await readOnce(asOf)
    // 读失败这一轮就没有可说的：不进提交循环，也不让异常冒到采集路径上。
    if (reading === undefined) return Object.freeze([])
    const candidates = selectFundingSignFlipNotificationCandidates(fundingSignFlipSignalsFromHistory(reading, asOf), asOf)
    const outcomes: NotificationSubmitOutcome[] = []
    for (const signal of candidates) {
      const request = buildFundingSignFlipNotificationRequest(signal, deps.timeZone())
      if (request !== undefined && deps.submit !== undefined) outcomes.push(await deps.submit(request))
    }
    return Object.freeze(outcomes)
  }

  /**
   * 读历史失败要留痕，且只留一次。
   *
   * 失败语义与持仓那条一致：这一轮不发通知，采集结果仍然算成功——把异常抛回采集路径会把一次
   * 通知侧读取失败升级成「这次采集失败」。
   */
  async function readOnce(asOf: string): Promise<FundingRateHistoryResult | undefined> {
    try {
      const reading = await deps.readHistory({ asOf })
      if (reading.state === 'unavailable') {
        traceReadFailure(reading.failureCode)
        return undefined
      }
      return reading
    } catch (error) {
      traceReadFailure(reasonCodeOf(error))
      return undefined
    }
  }
}

/**
 * 采集完再出站：先写入、再说话（与持仓那条同一条路径，不新造节奏、不加定时器）。
 *
 * - 来源关着（`unavailable`）时不推：没有新读数，就没有「刚发生」这回事；
 * - 通知失败不改变采集结果——结算点已经落盘了；
 * - 提交失败不重试：下一轮采集会带着同一个结算点再来一次，平台按 occurrence 合并。
 */
export function createSignalledFundingSignFlipRefresh<T extends { state?: string }>(input: Readonly<{
  refresh: () => Promise<T>
  readHistory: (input: Readonly<{ asOf: string }>) => Promise<FundingRateHistoryResult>
  timeZone: () => string
  submit?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  now?: () => string
}>): { refresh: () => Promise<T> } {
  return {
    async refresh(): Promise<T> {
      const result = await input.refresh()
      if (result.state === 'unavailable') return result
      if (input.submit === undefined) return result
      const notify = createFundingSignFlipNotifier({
        ...(input.submit === undefined ? {} : { submit: input.submit }),
        readHistory: input.readHistory,
        timeZone: input.timeZone,
        ...(input.now === undefined ? {} : { now: input.now })
      })
      try {
        await notify()
      } catch {
        // 采集结果已经落盘；一条通知发不出去不该让这次采集看起来失败。
      }
      return result
    }
  }
}

/** 结构化一行，不带叙事文案、不带读者配置：只有来源、规则与原因码。 */
function traceReadFailure(reasonCode: string): void {
  console.log(JSON.stringify({
    marker: 'MI_SIGNAL_READ_FAILED',
    sourceId: SIGNAL_READ_SOURCE_ID,
    ruleId: 'funding-sign-flip',
    reasonCode
  }))
}

/** 抛出来的错误没有 `reasonCode` 这个字段：能拿到一个短码就用它，拿不到就记 `read-failed`。 */
function reasonCodeOf(error: unknown): string {
  if (error !== null && typeof error === 'object') {
    const candidate = (error as { reasonCode?: unknown; code?: unknown }).reasonCode ?? (error as { code?: unknown }).code
    if (typeof candidate === 'string' && candidate.length > 0 && candidate.length <= 64) return candidate
  }
  return 'read-failed'
}

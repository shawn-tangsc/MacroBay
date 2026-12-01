import type { NewsSentimentRecord } from '../schema/newsSentiment'
import type { NewsSentimentTier, NewsSentimentTierThreshold } from '../../../contracts/newsSentimentTiers'
import { decideAlert, selectBaselineCandidates } from './newsSentimentAlertGate'
import type { NewsPushLedgerStore } from './newsPushLedgerStore'

/**
 * 推送出口：**判定点**。它只做三件事——读水位、过三闸、把「打算推 / 推到了 / 没推出去」记进账本。
 *
 * 真正的发送由调用方注入的 `deliver` 完成（平台的通知提交按批准表 N10 走），这样这个模块不需要
 * 认识通知运行时，用例也不需要起一个运行时。
 *
 * **两段式记账**（2026-12-01 事故后改）：投递前写 `pending`，投递之后按回执改成 `pushed` 或
 * `failed`（带原因码）。以前是「投递前就写 pushed」，提交静默失败时账本说推了、读者什么都没收到，
 * 重启也不补推——账本记的是**意图**，不是结果。
 *
 * 三种失败都要落地，不许悄悄当成推过：
 * - `deliver` 抛异常 → 记 `failed`，异常继续抛（调用方的 catch 照旧，行为不变）；
 * - `deliver` 返回 `{ok:false, reasonCode}` → 记 `failed`，返回 `{outcome:'failed'}`；
 * - 进程中途崩掉，只剩 `pending` → 超过时限由 `has()` 当「未知」放行重试（不是已推，也不是没推）。
 */
/**
 * 真正把一条告警交出去的那一步。**不叫 `submit`**：平台的生产者门禁把 `submit(` 当通知提交点扫，
 * 而这里交的是产品自己的出口（平台提交在装配那一层做），命名撞上会让门禁把它记成「解析不了的提交点」。
 */
/**
 * 投出去的结果：**回执**。只认「通道到底怎么答的」，不认「平台收了就算」。
 *
 * - `sent`：通道回执 `sent-accepted`——**只有这一种能让账本写 `pushed`**；
 * - `unknown`：发出去了但没拿到回执（`sent-unconfirmed`）——不能算推过，也不能重试
 *   （重试就是可能发两遍）；
 * - `not-delivered`：明确没到（通道失败 / 平台拒收 / 正文不齐）——放行重试；
 * - `merged` / `collapsed`：平台把这批折进了别的记录、或整条没落库——这一条**没有被投递**，
 *   且平台已处理，重试没有第二条，所以记 `failed` 的**终态**（契约
 *   `submit-merged-no-repush` / `submit-not-delivered`）；
 * - `delegated`：让渡给产品自己发，平台不投递——同样终态，账本不该催重试。
 *
 * 回执**必填**：以前的 `void` 让「没回执」默认成 `pushed`，正是这次事故的形状，留一个口子
 * 就等于留一个假账入口。
 */
export type NewsSentimentAlertDelivery =
  | { kind: 'sent' }
  | { kind: 'unknown' }
  | { kind: 'not-delivered'; reasonCode: string }
  | { kind: 'merged' }
  | { kind: 'collapsed' }
  | { kind: 'delegated' }

export type NewsSentimentAlertDeliverResult = NewsSentimentAlertDelivery

export type NewsSentimentAlertDeliver = (input: {
  itemId: string
  storyKey: string
  strength: NewsSentimentTier
  /** 原标题：数据，不翻译、不改写。 */
  headline: string
  /** 来源显示名：缺它就不提交（正文三段必须齐）。 */
  sourceName?: string
  /** 公开可访问的原文地址：缺它就不提交，也不产出动作。 */
  url?: string
  publishedAt: string
}) => Promise<NewsSentimentAlertDeliverResult> | NewsSentimentAlertDeliverResult

export function createNewsSentimentAlertOutlet(deps: {
  /**
   * 账本的三个面：闸门（`has`）、两段记账（`markPending` → `markDelivered` / `markFailed`）与水位。
   * **不收 `markPushed`**：那是「没有回执也当推过」的老写法，正是这次事故的形状。
   */
  ledger: Pick<NewsPushLedgerStore, 'has' | 'markPending' | 'markDelivered' | 'markFailed' | 'readWatermark'>
  deliver: NewsSentimentAlertDeliver
  now: () => string
  /** 读者设的强度门槛；缺省「中」——与今天的推送行为一致。 */
  threshold?: () => NewsSentimentTierThreshold
}) {
  return {
    /**
     * 评分落库之后的判定点。返回去向，供日志与用例断言：
     * `skipped` 带原因码，`pushed` 表示真的交给了提交。
     */
    async onJudged(
      record: Pick<
        NewsSentimentRecord,
        'itemId' | 'engine' | 'strength' | 'storyKey' | 'publishedAt'
      > & { headline: string; sourceName?: string; url?: string }
    ): Promise<
      | { outcome: 'pushed'; tier: NewsSentimentTier }
      | { outcome: 'skipped'; reason: string }
      /** `terminal`：平台已处理或结果未知，下一轮不再试。 */
      | { outcome: 'failed'; reason: string; terminal: boolean }
    > {
      const watermark = deps.ledger.readWatermark()
      // 开关默认关：没有水位就是「读者还没按过」，一条都不推——这是默认值，不是错误状态。
      if (!watermark) return { outcome: 'skipped', reason: 'outlet-disabled' }
      const decision = decideAlert({
        engine: record.engine,
        strength: record.strength,
        threshold: deps.threshold?.() ?? 'medium',
        ...(record.storyKey ? { storyKey: record.storyKey } : {}),
        publishedAt: record.publishedAt,
        enabledAt: watermark,
        now: deps.now(),
        alreadyPushed: deps.ledger.has(record.itemId, deps.now())
      })
      if (!decision.push) return { outcome: 'skipped', reason: decision.reason }
      const storyKey = record.storyKey!
      const eventTypeId = 'market-intelligence.sentiment.alert'
      // 第一段：**打算推**。这一笔不构成「推过了」，它只说明有一条在途。
      deps.ledger.markPending({
        itemId: record.itemId,
        storyKey,
        eventTypeId,
        pushedAt: deps.now()
      })
      let delivery: NewsSentimentAlertDelivery
      try {
        const receipt = await deps.deliver({
          itemId: record.itemId,
          storyKey,
          strength: decision.tier,
          headline: record.headline,
          ...(record.sourceName ? { sourceName: record.sourceName } : {}),
          ...(record.url ? { url: record.url } : {}),
          publishedAt: record.publishedAt
        })
        delivery = receipt
      } catch (error) {
        // 第二段之前的失败也要留账：记 failed 再原样抛，调用方的 catch 与以前一样。
        deps.ledger.markFailed({
          itemId: record.itemId,
          storyKey,
          eventTypeId,
          at: deps.now(),
          reasonCode: reasonCodeOfError(error)
        })
        throw error
      }
      // 第二段：回执 → 账本。**这一处是唯一映射点**（`ledgerWriteOf`），装配层不再判一次。
      const write = ledgerWriteOf(delivery)
      if (write.status === 'failed') {
        deps.ledger.markFailed({
          itemId: record.itemId,
          storyKey,
          eventTypeId,
          at: deps.now(),
          reasonCode: write.reasonCode,
          ...(write.terminal ? { terminal: true } : {})
        })
        return { outcome: 'failed', reason: write.reasonCode, terminal: write.terminal }
      }
      deps.ledger.markDelivered({ itemId: record.itemId, storyKey, eventTypeId, pushedAt: deps.now() })
      return { outcome: 'pushed', tier: decision.tier }
    }
  }
}

/**
 * 回执 → 账本写入。**全仓唯一一处**做这个决定，别在装配层再写一份：
 *
 * | 回执 | 账本 | 下一轮 |
 * |---|---|---|
 * | `sent`（通道 `sent-accepted`） | `pushed` | 不再推 |
 * | `unknown`（`sent-unconfirmed`） | `failed` 终态 · `submit-sent-unconfirmed` | 不再推（可能已到，重试会发两遍） |
 * | `not-delivered` | `failed` · 原原因码 | 放行重试 |
 * | `merged` | `failed` 终态 · `submit-merged-no-repush` | 不再推（平台已折进别的记录） |
 * | `collapsed` | `failed` 终态 · `submit-not-delivered` | 不再推（整条没落库） |
 * | `delegated` | `failed` 终态 · `submit-delegated` | 不再推（产品自己发） |
 *
 * `pushed` 只认第一行：账本说「推了」的唯一依据是通道受理回执，不是「平台收了我们的请求」。
 */
function ledgerWriteOf(delivery: NewsSentimentAlertDelivery):
  | { status: 'pushed' }
  | { status: 'failed'; reasonCode: string; terminal: boolean } {
  switch (delivery.kind) {
    case 'sent':
      return { status: 'pushed' }
    case 'not-delivered':
      return { status: 'failed', reasonCode: delivery.reasonCode, terminal: false }
    case 'unknown':
      return { status: 'failed', reasonCode: 'submit-sent-unconfirmed', terminal: true }
    case 'merged':
      return { status: 'failed', reasonCode: 'submit-merged-no-repush', terminal: true }
    case 'collapsed':
      return { status: 'failed', reasonCode: 'submit-not-delivered', terminal: true }
    case 'delegated':
      return { status: 'failed', reasonCode: 'submit-delegated', terminal: true }
  }
}

/** 开出口时一次算完基线：`publishedAt` 早于「现在 − 24h」的全量。 */
export function baselineForOutlet(
  items: ReadonlyArray<{ itemId: string; publishedAt: string }>,
  input: { now: string }
): string[] {
  return selectBaselineCandidates(items, input)
}

/**
 * 异常 → 账本里的原因码。只取**码**，不带 message：账本一行一个码，正文与凭据一概不落。
 *
 * 认识 `reasonCode` / `code` 两个字段（调用方用它们表达「哪一类失败」）；其余一律 `deliver-threw`。
 */
function reasonCodeOfError(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { reasonCode?: unknown; code?: unknown }
    for (const value of [candidate.reasonCode, candidate.code]) {
      if (typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(value)) return value
    }
  }
  return 'deliver-threw'
}

import type { NotificationDeliveryState } from '@platform/notifications/contracts/notificationContracts'
import type { DailyBriefingStore } from './dailyBriefingService'
import type { RedeliverReasonCode } from '@platform/notifications/runtime/notificationRedeliver'
import { getPosterPublish } from '@platform/ai/agent-platform/channels/channelPosterPublishRegistry'
import type { DailyBriefingDocument, DailyBriefingLocale } from '../../../contracts/dailyBriefing'
import type { DailyBriefingNoticeSubmit } from './dailyBriefingNotifier'
import { briefingTimeLabel, notifyDailyBriefing } from './dailyBriefingNotifier'
import type { BriefingDiagnosticLog } from './dailyBriefReadinessGate'

/**
 * 「把眼前这一版发布到手机」：**先把这一版写进通知记录，再用回执里的记录身份推那一条**。
 *
 * 顺序不是实现细节，是读者语义（2026-11-05）：按钮说的是「发布这一版」，不是「去库里找一条
 * 已经存在的记录」。所以库里没有记录时，先提交一次只记不发的完成事件（`deliver: false`，
 * 幂等合并），再拿**提交回执里的 `recordId`** 重投（契约 v2.32）。
 *
 * 键不在这里出现：模板串、产品前缀、分隔符、展开时机全归平台的声明与落库一处。产品手拼过一次，
 * 就是「看着英文版推成中文版」那类事故的来源（前缀拼错时平台只会说「记录不存在」）。
 *
 * 记录不存在时**不提交、不推**：给一份不存在的版次写「已完成」是假话，按钮该落
 * 「这一版还没生成」。提交拿不到回执（端口未装配、被拒、被折叠）时也不推——否则又是一次
 * 「以为推了」。
 */

export type BriefingPublishOutcome =
  | Readonly<{ kind: 'accepted'; recordId: string; delivery: NotificationDeliveryState; alreadySent?: boolean }>
  | Readonly<{
    kind: 'rejected'
    /**
     * `poster-refused` = 这次带了海报、但整条不发。**它只是类别**，具体原因在 `failureCode`：
     * 不带真码，界面只能印「被整条拒了」，读者和排查都读不出为什么（用户 2026-12-04）。
     */
    reason: 'edition-missing' | 'runtime-unavailable' | 'poster-refused' | RedeliverReasonCode
    /** 平台给的真码（`delivery-image-unavailable` / `channel-rejected` / …），原样带出。 */
    failureCode?: string
    /** 码之外的细节（如 `poster-outbox-unavailable`），原样带出。 */
    failureDetail?: string
  }>

export type BriefingPublishDeps = Readonly<{
  /**
   * 这一版本体（只读）：不存在就不该发布；存在时它的 `document.lede.text` 要一起带上。
   * 页头那句「今天开不开市」也取自这一份（`document.session`），不另读一次库。
   */
  readEdition: (input: Readonly<{ date: string; locale: DailyBriefingLocale; periodId: string }>) => Promise<Readonly<{
    document: {
      lede: { text: string }
      session?: DailyBriefingDocument['session']
      /**
       * 这一期自己的截止与它自己的时区：自动那条的正文里有「12/04 20:00」这个时刻，
       * 手动这条要发同一句就必须从同一处算出来，否则两条字面不同（用户 2026-12-04 20:0x）。
       */
      edition: Pick<DailyBriefingDocument['edition'], 'windowEnd' | 'timeZone'>
    }
  }> | undefined>
  /** 通知提交端口；未装配时无法先写记录。 */
  submit: DailyBriefingNoticeSubmit | undefined
  /** 平台「把这条已有记录再推一次手机」的入口；未装配时按钮落 runtime-unavailable。 */
  /** 结构化诊断（appLog）：导读命中动作词时记一行。 */
  log?: BriefingDiagnosticLog
  redeliver: ((input: Readonly<{ recordId: string; editionId: string; locale: string }>) => Promise<
    | Readonly<{ kind: 'accepted'; recordId: string; delivery: NotificationDeliveryState }>
    | Readonly<{ kind: 'rejected'; reason: RedeliverReasonCode }>
  >) | undefined
  now: () => string
}>

/** 记录里存的那一版身份；与页面上的 `editionId` 同一公式，平台拿它核对。 */
export function briefingPushEditionId(input: Readonly<{ date: string; locale: string; periodId: string }>): string {
  return `${input.date}:${input.locale}:${input.periodId}`
}

/** 平台重投入口的形状；服务层只透传，不自己拼结果。 */
export type BriefingRedeliver = NonNullable<BriefingPublishDeps['redeliver']>

/**
 * 服务侧只需要这一个入口：把存储、通知端口与时钟交给它，拿回 `publishToPhone` 方法。
 * 抽成工厂是为了让服务在体积门上不再加长——那里已经有 200 行生成流程，不该再多一段搬运。
 */
export function createPublishToPhone(deps: Readonly<{
  store: Pick<DailyBriefingStore, 'get'>
  submit: DailyBriefingNoticeSubmit | undefined
  redeliver: BriefingRedeliver | undefined
  log?: BriefingDiagnosticLog
  now: () => string
}>): (input: Readonly<{ date: string; locale: DailyBriefingLocale; periodId: string; withPoster?: boolean }>) => Promise<BriefingPublishOutcome> {
  return (input) => publishBriefingToPhone({
    readEdition: (edition) => deps.store.get(edition.date, edition.locale, edition.periodId),
    submit: deps.submit,
    redeliver: deps.redeliver,
    ...(deps.log === undefined ? {} : { log: deps.log }),
    now: deps.now
  }, input)
}

export async function publishBriefingToPhone(
  deps: BriefingPublishDeps,
  input: Readonly<{
    date: string
    locale: DailyBriefingLocale
    periodId: string
    /** 本次请求**是否带了海报**：路由只看这一个意图，不看暂存区里有什么。 */
    withPoster?: boolean
  }>
): Promise<BriefingPublishOutcome> {
  const edition = await deps.readEdition(input).catch(() => undefined)
  if (edition === undefined) return { kind: 'rejected', reason: 'edition-missing' }
  if (deps.redeliver === undefined) return { kind: 'rejected', reason: 'runtime-unavailable' }
  const editionId = briefingPushEditionId(input)
  // 先写/更新记录（deliver: false）：库里已有这一版的记录时这一步是合并，不会多一行。
  // **正文交的就是自动那条的同一份成品**（同一个 `readyCopy`：标题 + 事实句 + 开市句 + 导读），
  // 包括「12/04 20:00」那个时刻——它由这一期自己的截止与时区算出来，不是另编一句。
  //
  // 为什么必须逐字相同：合并规则里「正文取最新一次」，手动这条若少传一段，它会把自动写好的
  // 记录正文**覆盖**成残缺版，随后重投发出去的就是残缺那句（用户 2026-12-04 20:0x 比出来的差异）。
  const receipt = await notifyDailyBriefing(deps.submit, {
    kind: 'ready', date: input.date, periodId: input.periodId, editionId, locale: input.locale, deliver: false,
    lede: edition.document.lede.text,
    timeLabel: briefingTimeLabel(edition.document.edition.windowEnd, edition.document.edition.timeZone),
    // 页头那句开市状态同出一源（`document.session`）：普通日子没有这个字段，正文就不多一段。
    ...(edition.document.session === undefined ? {} : { session: edition.document.session })
  }, deps.now(), deps.log)
  // 推的是**回执里那条记录**，不是自己拼出来的键：没有回执就没有可推的东西，不许假装推了。
  if (
    receipt === null ||
    receipt.kind === 'rejected' ||
    receipt.kind === 'delegated' ||
    receipt.kind === 'collapsed' ||
    // 常态事件不落库（2026-12-12「只有失败才记录」）：没有记录就没有可推的东西。
    // 日报完成属于「常态」，所以这条**本该被平台收到**——真落到这里说明分类表把它判错了，
    // 那时也不能假装推了：回 runtime-unavailable，让上层报「没拿到记录」。
    receipt.kind === 'ignored'
  ) {
    return { kind: 'rejected', reason: 'runtime-unavailable' }
  }
  // **文字先发**：走平台「把这条已有记录再推一次」那一个入口——与自动推送同一条流水线、同一份
  // 记录里的成品句子（title / body / reason 全从这里取）。手动侧不再自己拼「徽记行 + 导读」，
  // 那是第二份文案，两处各拼一次就会长成两句不同的话（用户 2026-12-04 20:0x 的要求）。
  const text = await deps.redeliver({ recordId: receipt.recordId, editionId, locale: input.locale })
  if (text.kind === 'rejected') return { kind: 'rejected', reason: text.reason }
  // 只发文字：到这里就完事。图片那一路连试都不试（读者选的是「只发文字」，不是「先图后文」）。
  if (input.withPoster !== true) return { kind: 'accepted', recordId: receipt.recordId, delivery: text.delivery }
  // **图跟在文字后面**，不是把导读塞进图里：图带 caption 就与刚才那条文字重复了一遍。
  // 发图仍走平台「按通道能力发这一版海报」那一个入口；`caption: ''` 是「图上不写字」的唯一表达。
  const poster = getPosterPublish()
  if (poster === null) return { kind: 'accepted', recordId: receipt.recordId, delivery: text.delivery }
  const sent = await poster({
    recordId: receipt.recordId,
    edition: { date: input.date, periodId: input.periodId, locale: input.locale },
    caption: '',
    mode: 'image'
  })
  if (sent.kind === 'published') {
    // 一张都没发，是因为**这一版刚才已经发过了**（平台按已送达通道跳过重发）：完成态，不是失败。
    // 以前它被写成「整条被拒」——读者连点三次看到三根红条，而手机上早就有那张图（2026-12-04）。
    const alreadySent = sent.nothingToSend === true
    return { kind: 'accepted', recordId: receipt.recordId, delivery: sent.delivery, ...(alreadySent ? { alreadySent: true } : {}) }
  }
  // 图没发出去。文字已经先走了，所以这里只报**图这一段**：码原样带出给界面分句，也写一条 appLog
  // （这一支以前一句都不记）。重试只会补图——文字那条已在终态，平台不会重发第二遍。
  const failureCode = sent.code ?? 'channel-rejected'
  deps.log?.('warn', 'MI_DAILY_BRIEF_PUSH_REFUSED', { editionId, code: failureCode, ...(sent.detail === undefined ? {} : { detail: sent.detail }) })
  return { kind: 'rejected', reason: 'poster-refused', failureCode, ...(sent.detail === undefined ? {} : { failureDetail: sent.detail }) }
}

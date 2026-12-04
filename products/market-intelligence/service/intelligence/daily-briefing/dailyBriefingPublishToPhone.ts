import type { NotificationDeliveryState } from '@platform/notifications/contracts/notificationContracts'
import type { DailyBriefingStore } from './dailyBriefingService'
import type { RedeliverReasonCode } from '@platform/notifications/runtime/notificationRedeliver'
import { getPosterPublish } from '@platform/ai/agent-platform/channels/channelPosterPublishRegistry'
import type { DailyBriefingDocument, DailyBriefingLocale } from '../../../contracts/dailyBriefing'
import type { DailyBriefingNoticeSubmit } from './dailyBriefingNotifier'
import { notifyDailyBriefing } from './dailyBriefingNotifier'
import type { BriefingDiagnosticLog } from './dailyBriefReadinessGate'
import { briefingBadgeTitleLine } from './dailyBriefingNoticeSentences'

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
    document: { lede: { text: string }; session?: DailyBriefingDocument['session'] }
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
/**
 * 手动「发布频道」的 caption：**徽记标题行 + 空行 + 导读**。
 *
 * 导读为空时只留标题行（不留一个空段）。平台的「图不带 caption」是**自动那条**的既有约定，
 * 手动这条本来就能带 caption——这里只改内容，不动平台约定。
 */
export function briefingPushCaption(subject: Readonly<{ lede: string }>, locale: DailyBriefingLocale): string {
  const title = briefingBadgeTitleLine(locale)
  const lede = subject.lede.trim()
  return lede === '' ? title : `${title}\n\n${lede}`
}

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
  const receipt = await notifyDailyBriefing(deps.submit, {
    kind: 'ready', date: input.date, periodId: input.periodId, editionId, locale: input.locale, deliver: false,
    // 手动那条也带导读：从这一版的 document 取，和自动路径共用同一个拼句函数。
    // 页头那句开市状态同出一源（`document.session`）：普通日子没有这个字段，正文就不多一段。
    lede: edition.document.lede.text,
    ...(edition.document.session === undefined ? {} : { session: edition.document.session })
  }, deps.now(), deps.log)
  // 推的是**回执里那条记录**，不是自己拼出来的键：没有回执就没有可推的东西，不许假装推了。
  if (receipt === null || receipt.kind === 'rejected' || receipt.kind === 'delegated' || receipt.kind === 'collapsed') {
    return { kind: 'rejected', reason: 'runtime-unavailable' }
  }
  // **路由按本次请求的意图**：这次带了海报才走海报那一路（按通道能力选形态），
  // 没带就照旧只发文字——暂存区里躺着旧海报也不许改变这次发什么（否则「只发文字」会发出图）。
  const poster = getPosterPublish()
  if (poster !== null) {
    const sent = await poster({
      recordId: receipt.recordId,
      edition: { date: input.date, periodId: input.periodId, locale: input.locale },
      // 手动这条只有「图 + 导读」，读者在图和字上都看不到「哪一类」。caption 开头补一行徽记标题
      // （用户 2026-12-04）；值取自那张唯一表，不在这里写 emoji / 干支。
      // 紧贴**这一个**构造器：一次只有「导读文本 + 语言」两个输入，两条发送路径共用。
      caption: briefingPushCaption({ lede: edition.document.lede.text }, input.locale),
      // 意图：这次带了海报就按通道能力发图；没带就是「只发文字」（每条通道都发导读）。
      mode: input.withPoster === true ? 'image' : 'text'
    })
    if (sent.kind === 'published') {
      // 一条通道都没发，是因为**这一版刚才已经发过了**（平台按已送达通道跳过重发）：完成态，不是失败。
      // 以前它被写成「整条被拒」——读者连点三次看到三根红条，而手机上早就有那张图（2026-12-04）。
      const alreadySent = sent.channels.length === 0
      return { kind: 'accepted', recordId: receipt.recordId, delivery: sent.delivery, ...(alreadySent ? { alreadySent: true } : {}) }
    }
    // 整条不发：不偷偷降级成纯文字（图生成/来源/导读长度与「通道没能力」是两件事）。
    // 但**原因必须带出来**：码进回执给界面分句，也写一条 appLog（这一支以前一句都不记）。
    const failureCode = sent.code ?? 'channel-rejected'
    deps.log?.('warn', 'MI_DAILY_BRIEF_PUSH_REFUSED', { editionId, code: failureCode, ...(sent.detail === undefined ? {} : { detail: sent.detail }) })
    return { kind: 'rejected', reason: 'poster-refused', failureCode, ...(sent.detail === undefined ? {} : { failureDetail: sent.detail }) }
  }
  return deps.redeliver({ recordId: receipt.recordId, editionId, locale: input.locale })
}

/**
 * 新提交路径的**纯规划器**（契约 §3.2 / §4 / §5.1 / §7 / §16 / §6.1）。
 *
 * 这里只回答「这条提交会变成什么」：拒收、抑制、合并、还是新建一条；以及新建时
 * 每个表面该不该排进投递队列。**不碰文件、不发通知、不维护版本**——那些由 runtime 做，
 * 这样规划器的每条分支都能直接用构造数据测，不需要一个运行中的通知文件。
 *
 * 现在的边界：目录、批准表、订阅表、键构造函数都从注入进来；`productId` 由目录给，
 * 不从请求读——请求改不了自己的归属（§16.2b）。
 */
import type { NotificationCopyKey } from '../../i18n/notificationCopy'
import {
  isNonActionableOccurrence,
  type NotificationApprovedLevel,
  type NotificationEventCatalog,
  type NotificationEventCatalogEntry
} from '../contracts/notificationEventCatalog'
import {
  isNotificationDedupeBuilderId,
  notificationDedupeBuilders
} from '../contracts/notificationDedupeKeys'
import type {
  NotificationAction,
  NotificationChannel,
  NotificationDedupeVars,
  NotificationRecord,
  NotificationRequest,
  NotificationRuntimeSettings,
  NotificationSignalSeverity,
  NotificationSubmitOutcome,
  NotificationSubmitRequest
} from '../contracts/notificationContracts'
import { createNotificationId } from '../store/notificationStore'
import { isInsideQuietHours, type QuietHoursDecision } from './quietHours'
import { decideQuietHoursBypass } from './notificationBypassQualification'
import { resolveSubmitSurfaces, type NotificationSurfaceDecision } from './notificationSurfaceDecision'
import { centerAdmissionOf } from '../contracts/notificationCenterAdmission'
import type { NotificationCategory } from '../contracts/notificationEventCatalog'
import { applySurfaceNarrowing, effectiveLevels } from './notificationSurfaceLevels'
import {
  crossProductPrefix,
  invalidExternalAction,
  isInvalidDedupeVars,
  isSignalSeverity,
  missingRenderedField,
  resolveBodyKey,
  resolveDedupeKey,
  resolveKeyByVariant,
  usesStaleIntradayBucketShape
} from './notificationSubmitValidation'
import { actionLabelRejection } from './notificationActionLabelRejection'


export type NotificationSubmitPlan =
  | { kind: 'rejected'; outcome: Extract<NotificationSubmitOutcome, { kind: 'rejected' }> }
  | {
      kind: 'new'
      record: NotificationRecord
      levels: readonly NotificationApprovedLevel[]
      /**
       * 这次提交的**免打扰决定**（只算一次）：投递路由拿它，不再自己重算。
       * `bypassed` 只对「读者亲手点的诊断 + 已批穿透 + 测试命名空间」为真。
       */
      quietHours: QuietHoursDecision
      /**
       * 同一组两条通知的存量选择对不上（历史数据/半次写入）：三面已按「都关」处理，
       * 调用方**必须**记一行诊断——否则「都关」看起来跟读者自己关掉一模一样。
       */
      surfaceConflict: boolean
      /** 旧提交形状，供 `mergeDuplicateNotification` 的字段读取（不用于标题/动作）。 */
      incoming: NotificationRequest
      outcome: Extract<NotificationSubmitOutcome, { kind: 'accepted' }>
    }
  | {
      kind: 'merge'
      /** 本次提交真正排上的档位（用于判「第二次是否更宽」）。 */
      levels: readonly NotificationApprovedLevel[]
      quietHours: QuietHoursDecision
      duplicate: NotificationRecord
      incoming: NotificationRequest
      /** `condition` 窗口内再提交算「又一次」；`occurrence` 的重复上报不计数。 */
      incrementCount: boolean
    }

export type NotificationSubmitPlanInput = {
  catalog: NotificationEventCatalog
  settings: NotificationRuntimeSettings
  /** 平台支不支持桌面通知（`Notification.isSupported()`）。判定只认这一个外部事实。 */
  desktopSupported: boolean
  request: NotificationSubmitRequest
  duplicate?: NotificationRecord
  /** 今天（**UTC 自然日**）这个事件已落几条、最近一次何时：由调用方从记录数出，不另设计数器。 */
  sameEventToday?: Readonly<{ count: number; lastOccurredAt: string | null }>
  /** 今天（UTC）关键事实事件已经穿掉免打扰的条数：平台从记录数，不由生产者给。 */
  criticalFactBypassesToday?: number
  now: string
  /** 读者时区（`clock.timeZone()`）：免打扰按它算；拿不到时判 `unknown` 且**不静音**（宁可多响一次）。 */
  timeZone: string
}

function rejected(
  reason: Extract<NotificationSubmitOutcome, { kind: 'rejected' }>['reason'],
  message: string
): Extract<NotificationSubmitPlan, { kind: 'rejected' }> {
  return { kind: 'rejected', outcome: { kind: 'rejected', reason, message } }
}

export function planNotificationSubmit(input: NotificationSubmitPlanInput): NotificationSubmitPlan {
  const entry = input.catalog.get(input.request.eventTypeId)
  if (entry === undefined) {
    return rejected('unknown-event-type', `notification event "${input.request.eventTypeId}" is not registered`)
  }
  if (entry.deprecated === true) {
    return rejected('unknown-event-type', `notification event "${entry.id}" is deprecated`)
  }
  if (entry.requiresUserAction && input.request.actions.length === 0) {
    return rejected('missing-action', `notification event "${entry.id}" requires at least one action`)
  }
  // 「看原文」动作的四条边界（契约 §7.5 ⑫）：各给一个具名原因，别让它落成「按钮有时在有时不在」。
  const badExternalAction = invalidExternalAction(input.request.actions)
  if (badExternalAction !== undefined) {
    return rejected(badExternalAction.reason, `notification event "${entry.id}" ${badExternalAction.message}`)
  }
  const badActionLabel = actionLabelRejection(input.request.actions, entry.productId)
  if (badActionLabel !== undefined) return { kind: 'rejected', outcome: badActionLabel }

  // 信号严重度只认三档闭集：类型层挡得住编译期，运行期还要挡一次（IPC / 生产者 / JS 调用点）。
  // 放行 `critical` 会让 `highestSeverity` 一次抬到顶，之后永不再升级——而且看起来一切正常。
  if (input.request.signalSeverity !== undefined && !isSignalSeverity(input.request.signalSeverity)) {
    return rejected(
      'invalid-signal-severity',
      `notification event "${entry.id}" received signalSeverity "${String(input.request.signalSeverity)}"; expected low | medium | high`
    )
  }

  // 源头没拼完：成品缺语言或某段空串 → **拒收，不落库**（契约 v2.56）。
  // 降级是「发出去了但少一句」，拒收是「根本不该发」；源头没拼完照发，读者拿到的就是半句话。
  if (input.request.rendered !== undefined) {
    const missing = missingRenderedField(input.request.rendered, input.request.edition?.locale)
    if (missing !== undefined) {
      return rejected('copy-missing', `notification event "${entry.id}" submitted incomplete copy: ${missing}`)
    }
  }

  // 成品句子在手时**根本不读键**：变体表、正文键、理由键都不参与（契约 v2.56）。
  // 否则「声明了变体表却交成品」会被 bodyVariant 那道门拒掉，而且记录里会多挂一份已作废的正文来源。
  const bodyKey = input.request.rendered !== undefined ? undefined : resolveBodyKey(entry, input.request)
  if (bodyKey === null) {
    return rejected('unknown-body-variant', `notification event "${entry.id}" has no body variant "${input.request.bodyVariant ?? ''}"`)
  }
  // 标题与理由的变体：与正文同形、同一条规则（声明了变体表就必须给对名字，不退回默认键）。
  // 退回默认键会印出一句措辞对不上情形的话（无预期值却写「高于预期」），那正是要修的缺陷。
  const titleKey = resolveKeyByVariant(entry.titleKey, entry.titleKeyByVariant, input.request.titleVariant)
  if (titleKey === null) {
    return rejected('unknown-body-variant', `notification event "${entry.id}" has no title variant "${input.request.titleVariant ?? ''}"`)
  }
  const reasonKey = resolveKeyByVariant(entry.reasonKey, entry.reasonKeyByVariant, input.request.reasonVariant)
  if (reasonKey === null) {
    return rejected('unknown-body-variant', `notification event "${entry.id}" has no reason variant "${input.request.reasonVariant ?? ''}"`)
  }

  // 旧的日内键形状（带时间桶）现在构造不出键；单列一个原因，别让它落成「没有键」这种含糊说法。
  if (usesStaleIntradayBucketShape(input.request.dedupeVars)) {
    return rejected(
      'stale-signal-dedupe-vars',
      `notification event "${entry.id}" received a moduleSignal intraday key with observedAt/bucketMs; the intraday key carries no time (contract v2.43 §7.4)`
    )
  }

  const rawDedupeKey = resolveDedupeKey(entry, input.request.dedupeVars)
  if (rawDedupeKey === undefined) {
    return rejected('missing-dedupe-key', `notification event "${entry.id}" did not expand to a dedupe key`)
  }
  if (isInvalidDedupeVars(entry, input.request.dedupeVars)) {
    return rejected('invalid-dedupe-vars', `notification event "${entry.id}" received dedupe vars for another builder`)
  }
  const crossProduct = crossProductPrefix(input.catalog, rawDedupeKey, entry.productId)
  if (crossProduct !== undefined) {
    return rejected('cross-product-key', `dedupe key belongs to "${crossProduct}", not "${entry.productId}"`)
  }
  // 测试与真实**永不互相吞掉**：同一个键、两个域（§2），前缀只在这一处加。
  const dedupeKey = input.request.namespace === 'test' ? `test:${entry.productId}|${rawDedupeKey}` : `${entry.productId}|${rawDedupeKey}`

  // 当日上限与最小间隔：只在**会新建记录**的提交上判（合并进已有那一条不算新的一条）。
  // 数从记录里来（`sameEventToday`），这一处只负责比大小——所以平台与生产者不会各有一套阈值。
  // `dailyLimit` 是**可选**的：没写就不判。0′（读者手动点的那次失败）就是靠「没写」拿到豁免，
  // 不是靠某个特判分支——特判会在下一次改造里被顺手删掉。
  if (input.duplicate === undefined) {
    const sentToday = input.sameEventToday?.count ?? 0
    if (entry.dailyLimit !== undefined && sentToday >= entry.dailyLimit) {
      return rejected(
        'daily-limit-reached',
        `notification event "${entry.id}" already sent ${sentToday} of ${entry.dailyLimit} today (UTC); this one is refused, not silently dropped`
      )
    }
    const last = input.sameEventToday?.lastOccurredAt
    if (entry.minimumGapMs !== undefined && typeof last === 'string') {
      const elapsed = Date.parse(input.now) - Date.parse(last)
      if (Number.isFinite(elapsed) && elapsed < entry.minimumGapMs) {
        return rejected(
          'minimum-gap-active',
          `notification event "${entry.id}" sent ${elapsed}ms ago; the declared gap is ${entry.minimumGapMs}ms`
        )
      }
    }
  }

  // 读者选择 + 三个面：判定在 `notificationSurfaceDecision.ts`（契约 §5.1 / §5.5）。
  const { surfaces, conflict: surfaceConflict } = resolveSubmitSurfaces({
    entry,
    list: () => input.catalog.list(),
    settings: input.settings,
    desktopSupported: input.desktopSupported,
    // 变体参与分档（leg-status）：判据只有 `centerAdmissionOf` 一处，这里只负责把变体交过去。
    ...(input.request.bodyVariant === undefined ? {} : { variant: input.request.bodyVariant })
  })
  // 免打扰**只算这一次**：手机这一档按它摘掉（验收 S6 / 用户测试单第 18 条「只进中心，
  // 不弹、不发手机」），同一个决定原样传给投递路由——两处各判会产出「一处放过、另一处筛掉」的假事实。
  const insideQuietHours = isInsideQuietHours(input.settings, {
    now: () => new Date(input.now),
    timeZone: () => input.timeZone
  })
  // 穿透只有两种资格（判定在 `notificationBypassQualification`，一份实现）：
  // - 诊断事件 + 读者亲手点（`namespace: 'test'`）：三档全试，回执才说得清哪一档到了；
  // - 关键事实（`criticalFact`）：真事件，发生即说，但**类级每日额度**用完就降成只落中心。
  const bypass = decideQuietHoursBypass({
    insideQuietHours,
    approvedBypassQuietHours: entry.approvedBypassQuietHours,
    diagnostic: entry.diagnostic === true,
    criticalFact: entry.criticalFact === true,
    ...(input.request.namespace === undefined ? {} : { namespace: input.request.namespace }),
    criticalFactBypassesToday: input.criticalFactBypassesToday ?? 0
  })
  const bypassQuietHours = bypass.bypassed
  const quietHours: QuietHoursDecision = {
    inside: insideQuietHours,
    bypassed: bypassQuietHours,
    ...(bypass.qualification === undefined ? {} : { qualification: bypass.qualification }),
    ...(bypass.suppressedReason === undefined ? {} : { suppressedReason: bypass.suppressedReason })
  }
  const approved = effectiveLevels(surfaces, !insideQuietHours || bypassQuietHours)
  // 按次收窄（`narrowedDisruptionLevels`）：**只许收窄、不许放大**。`center` 与其余档一样可被收窄掉
  // （它是批准档之一，不是必达记录）；不传＝按批准表来。
  const narrowed = input.request.narrowedDisruptionLevels
  if (narrowed !== undefined) {
    // 收窄只能**变少**、不能**变出**：出现批准表没批的档位就是生产者写错了，**拒收**，
    // 不静默求交（那会让生产者以为那一档发出去了）。与「申请了未批准的档位」同一个处理。
    // 判「越权」只能对**批准表**：`approved` 是本次生效面（免打扰、分类裁定都会把它收窄），
    // 拿它判会把「读者被免打扰」误报成「生产者写错了档位」。
    const unapproved = narrowed.filter((level) => !entry.approvedDisruptionLevels.includes(level))
    if (unapproved.length > 0) {
      return rejected('surface-not-approved', `notification event "${entry.id}" narrowed to an unapproved level: ${unapproved.join(', ')}`)
    }
  }
  const levels = narrowed === undefined
    ? approved
    : approved.filter((level) => narrowed.includes(level))
  // 收窄能把 `center` 撤掉——但**只对允许省略 center 的事件成立**。装配期守卫（目录登记时）挡的是
  // 「批准表本身不写 center」，按次收窄是另一条能产生投递的路：失败、要读者动手、持续状况的事件
  // 只要提交时传一个不含 center 的收窄，就绕开了那条守卫，读者会丢一条该留在中心的事实。
  // 判据直接复用目录那一份（`isNonActionableOccurrence`），不在这里复制第二套条件。
  // 2026-12-11：常态事件按新口径**本来就不进中心**，所以「必须有中心」只在它允许进中心时才成立——
  // 否则这条守卫会把「常态只推手机」整条拒掉（现场：提醒类事件全部变成 surface-not-approved）。
  if (!levels.includes('center') && !isNonActionableOccurrence(entry) && centerAdmissionOf(entry, input.request.bodyVariant)) {
    return rejected(
      'surface-not-approved',
      `notification event "${entry.id}" requires a centre record and cannot be narrowed away`
    )
  }
  // 地址规范化**只做一次**，写进记录：之后中心按钮与手机末尾那一行读的是同一个值。
  // 两端各 trim 一次不算保证——一个带首尾空白的地址会「中心能开、手机打不开」，读者只会觉得推错了。
  const request: NotificationSubmitRequest = { ...input.request, actions: input.request.actions.map(normalizeActionUrl) }
  const incoming = toLegacyRequest(entry, request, dedupeKey, levels, bodyKey, titleKey, reasonKey)
  if (input.duplicate) {
    return {
      kind: 'merge',
      levels,
      duplicate: input.duplicate,
      incoming,
      quietHours,
      // 计数：持续状况按窗口累加；**异常事件**也累加（2026-12-11）——
      // 同一天反复发生要能说「一共 N 次」，否则「桌面通知被拒了 47 次」在中心里只有一条、没有次数。
      // 次数不再表达严重程度（2026-12-11 遥信模型：报警是状态，不是计数）。
      incrementCount: entry.dedupeUnit === 'condition'
    }
  }

  const record = createRecord(entry, request, dedupeKey, levels, surfaces, bodyKey, input.now, titleKey, reasonKey)
  return {
    kind: 'new',
    record,
    levels,
    quietHours,
    surfaceConflict,
    incoming,
    outcome: { kind: 'accepted', recordId: record.id, levels, suppressedLevels: [] }
  }
}

/**
 * 生效表面 = 批准 ∩ 开关（桌面优先互斥）。手机那一档仍按批准：**投递层**还要再判
 * 「频道事件表勾了 ∩ 频道启用 ∩ 频道可用」，两处各判自己那一半，不在这里替它猜。
 */

/**
 * 「看原文」的地址在**进记录那一刻规范化一次**，之后中心按钮与手机末尾那一行读的是同一个值。
 *
 * 两端各 trim 一次不算保证：一个带首尾空白的地址，在中心能打开、在手机上打不开，读者会以为推错了
 * （界面规范 §3.2 的硬要求是「两边必须是同一个地址」）。所以规范化只做一次，写在记录上。
 */
function normalizeActionUrl(action: NotificationAction): NotificationAction {
  if (action.kind !== 'open-external' || typeof action.url !== 'string') return action
  return { ...action, url: action.url.trim() }
}

function toLegacyRequest(
  entry: NotificationEventCatalogEntry,
  request: NotificationSubmitRequest,
  dedupeKey: string,
  levels: readonly NotificationApprovedLevel[],
  bodyKey: string | undefined,
  titleKey: string,
  reasonKey: string
): NotificationRequest {
  const localChannels = levels.filter((level): level is NotificationChannel =>
    level === 'center' || level === 'toast' || level === 'desktop'
  )
  return {
    owner: entry.productId === 'platform' ? 'platform' : 'product',
    ...(entry.productId === 'platform' ? {} : { productId: entry.productId }),
    sourceId: entry.id,
    eventTypeId: entry.id,
    titleKey: titleKey as NotificationCopyKey,
    ...(request.titleParams === undefined ? {} : { titleParams: request.titleParams }),
    ...(bodyKey === undefined ? {} : { bodyKey: bodyKey as NotificationCopyKey }),
    ...(request.bodyParams === undefined ? {} : { bodyParams: request.bodyParams }),
    ...(request.rendered === undefined ? { reasonKey: reasonKey as NotificationCopyKey } : {}),
    ...(request.reasonParams === undefined ? {} : { reasonParams: request.reasonParams }),
    ...(request.rendered === undefined ? {} : { rendered: request.rendered }),
    severity: request.severity ?? 'info',
    priority: 'normal',
    // 没有本机档就是空数组：中心不再是兜底（批准表没写 center 就不进中心）。
    requestedChannels: [...localChannels],
    ...(request.actions.length === 0 ? {} : { actions: [...request.actions] }),
    ...(request.deeplink === undefined ? {} : { deeplink: request.deeplink }),
    dedupeKey,
    ...(request.correlationId === undefined ? {} : { correlationId: request.correlationId }),
    ...(request.edition === undefined ? {} : { edition: request.edition }),
    ...(request.editionPoster === undefined ? {} : { editionPoster: request.editionPoster }),
    ...(request.editionPosterCaption === undefined ? {} : { editionPosterCaption: request.editionPosterCaption }),
    ...(request.editionPosterRow === undefined ? {} : { editionPosterRow: request.editionPosterRow }),
    ...(request.sourceAgentId === undefined ? {} : { sourceAgentId: request.sourceAgentId })
  }
}

function createRecord(
  entry: NotificationEventCatalogEntry,
  request: NotificationSubmitRequest,
  dedupeKey: string,
  levels: readonly NotificationApprovedLevel[],
  surfaces: Readonly<{ desktop: boolean; toast: boolean }>,
  bodyKey: string | undefined,
  now: string,
  titleKey: string,
  reasonKey: string
): NotificationRecord {
  // `deliver: false`：只落记录、不排任何投递面；记录内容与 `occurrenceCount` 照常。
  const deliver = request.deliver !== false
  const localChannels = levels.filter((level): level is NotificationChannel =>
    level === 'center' || level === 'toast' || level === 'desktop'
  )
  const delivery: NotificationRecord['delivery'] = {}
  if (deliver) {
    // 互斥在这里落成数据：两个表面**不许同时**有交付条目（设计 §2）。
    if (surfaces.desktop) delivery.desktop = { state: 'queued', at: now }
    else if (surfaces.toast) delivery.toast = { state: 'queued', at: now }
    if (levels.includes('channel')) delivery.push = { state: 'queued', at: now }
  }
  return {
    id: createNotificationId(),
    owner: entry.productId === 'platform' ? 'platform' : 'product',
    ...(entry.productId === 'platform' ? {} : { productId: entry.productId }),
    sourceId: entry.id,
    eventTypeId: entry.id,
    delivery,
    ...(request.rendered === undefined
      ? { titleKey: titleKey as NotificationCopyKey }
      : { rendered: request.rendered }),
    ...(request.titleParams === undefined ? {} : { titleParams: request.titleParams }),
    ...(bodyKey === undefined ? {} : { bodyKey: bodyKey as NotificationCopyKey }),
    ...(request.bodyParams === undefined ? {} : { bodyParams: request.bodyParams }),
    ...(request.rendered === undefined ? { reasonKey: reasonKey as NotificationCopyKey } : {}),
    ...(request.reasonParams === undefined ? {} : { reasonParams: request.reasonParams }),
    severity: request.severity ?? 'info',
    priority: 'normal',
    appliedLevels: [...levels],
    // 空数组是合法的：只有手机档的事件不在本机任何表面留条目（记录仍在，只是不进中心）。
    channels: [...localChannels],
    state: 'unread',
    ...(request.deeplink === undefined ? {} : { deeplink: request.deeplink }),
    actions: [...request.actions],
    dedupeKey,
    ...(request.correlationId === undefined ? {} : { correlationId: request.correlationId }),
    ...(request.edition === undefined ? {} : { edition: request.edition }),
    ...(request.editionPoster === undefined ? {} : { editionPoster: request.editionPoster }),
    ...(request.editionPosterCaption === undefined ? {} : { editionPosterCaption: request.editionPosterCaption }),
    ...(request.editionPosterRow === undefined ? {} : { editionPosterRow: request.editionPosterRow }),
    ...(request.sourceAgentId === undefined ? {} : { sourceAgentId: request.sourceAgentId }),
    occurrenceCount: 1,
    createdAt: now,
    updatedAt: now
  }
}

/** 「异常」= 进中心的那一类，判据同 `centerAdmissionOf`（一处定义，两处引用）。 */
function isAnomaly(entry: { readonly id: string; readonly category: NotificationCategory }, variant?: string): boolean {
  return centerAdmissionOf(entry, variant)
}

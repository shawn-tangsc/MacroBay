import type { AppLanguage, AppSettings } from '@platform/settings/schema/appSettings'
import type { ProductManifest } from '@platform/product-manifest'
import type { ProductNotificationCatalog } from '@platform/notifications/contracts/productNotificationCatalog'
import { notificationCopy } from '@platform/i18n/notificationCopy'
import { createNotificationCopyPort, type JobTitleResolver } from '@platform/notifications/contracts/notificationCopyPort'
import { productNotificationCopyTables } from './notificationCopyTables'
import { createNotificationEventCatalog } from '@platform/notifications/contracts/notificationEventCatalog'
import { diagnosticLogFields } from '@platform/notifications/contracts/notificationDiagnosticLogFields'
import { PLATFORM_NOTIFICATION_APPROVALS, PLATFORM_NOTIFICATION_EVENTS } from '@platform/notifications/contracts/platformNotificationEvents'
import type {
  NotificationDiagnosticsSink,
  NotificationRuntimeSettings
} from '@platform/notifications/contracts/notificationContracts'
import { configureNotificationRuntime, getNotificationRuntime } from '@platform/notifications/ipc/registerNotificationIpc'
import { configureFailureReporter } from '@platform/notifications/producers/failureReportingPort'
import type { PosterChannelCapability } from '@platform/notifications/runtime/notificationPosterEvidence'
import { createChannelPushPort, type ChannelPushPortDeps } from '@platform/notifications/delivery/channelPushPort'
import { createChannelPosterPushPort, type ChannelPosterPushPortDeps } from '@platform/notifications/delivery/channelPosterPushPort'
import { getChannelPosterPushSource } from '@platform/channels/channelPosterPushRegistry'
import { resolvePushChannels, type PushChannelsResolution } from '@platform/notifications/delivery/pushChannelResolution'
import { createNotificationProducerOwnership } from '@platform/notifications/contracts/notificationProducerOwnership'
import type { DeliveryHooks } from '@platform/notifications/runtime/notificationRouting'
import { productNotificationCatalogs } from '@products/generated/productNotificationCatalogs'

/**
 * 通知运行时的装配。
 *
 * 搬家不是目的，**收口**才是：`app.ts` 里这一段原本是 10 行闭包，它读的是设置与时区两份状态。
 * 现在这两份状态由调用方按端口传进来，模块自己不知道设置存在哪儿——`app.ts` 只剩一行。
 *
 * 两处口径保持不变（都是从 `app.ts` 逐字搬过来的，不是重写）：
 * - **免打扰窗口按设置的读者时区判断**，不按运行机器；
 * - **桌面通知每次读设置拿当前语言**，所以切语言后连历史通知也按新语言解析。
 */
export type NotificationCompositionPorts = Readonly<{
  /** 当前设置。每次调用都重读，**不许缓存**：语言与时区随时会变。 */
  getSettings: () => Promise<AppSettings>
  /** 读者时区（设置里的那一个，不是运行机器的）。 */
  timeZone: () => string
  /** 装配期注入的产品 manifest：平台只读它们的 `notificationEvents`，不 import 产品代码。 */
  manifests: readonly ProductManifest[]
  /** 产品通知目录：事件声明、批准、文案与生产者认领由产品装配后注入。 */
  notificationCatalogs: readonly ProductNotificationCatalog[]
  /** 写提示开关 / 通道选择；由 app.ts 接到设置 store。 */
  updateSettings?: (patch: Partial<NotificationRuntimeSettings>) => Promise<void>
  /** 诊断出口（runtime §2）：**必传**，装配层接到 AppLog、测试给 recorder；缺了运行时一律编译不过。 */
  diagnostics: NotificationDiagnosticsSink
  /** 目标通道的唯一派生；App 组合根按通道投影注入，低层组合根由调用方给。 */
  resolvePushChannels?: () => Promise<PushChannelsResolution>
  /** 出站端口；装上后 pushWired 才为真。 */
  push?: DeliveryHooks['push']
  /** 简报海报端口（方案 §12.1）：不装＝这一版只发正文，`delivery.pushImage` 不出现。 */
  pushImage?: DeliveryHooks['pushImage']
  /** 通道侧「最近一次真实投递」（通道页/通知屏给读者核对用）；缺省时界面只说「没有记录」。 */
  lastDelivery?: (channelId: string) => {
    status: 'delivered' | 'failed' | 'unknown-after-send'
    at: string
    conversationLabel: string | null
  } | null
  /**
   * 通知设置页「发送到通道」那一行读的只读投影：可选通道 + 目标绑定。
   *
   * 不传的话运行时会把它当成「没有任何可投递通道」，界面就永远说「还没有可用通道」——
   * 明明能发、界面却说没有，这是最坏的一种谎：读者以为功能不存在。
   */
  getPushTargets?: () => Promise<readonly unknown[]>
  /**
   * 作业名解析（契约 v2.40）：按 `definitionId` 取作业定义上的 `JobTitle`，按当前语言选，
   * **不另建文案表**。不传就一律解析不到——那会整条降级成兜底句，不会印出 `definitionId`。
   */
  jobTitle?: JobTitleResolver
  /**
   * 通道的显示名与图片能力（#46 海报行）：由 app 组合根注入（它才有通道注册表）。
   * 不传时详情页那一行按「查不到能力」算——不猜，也不把不支持的通道算进分母。
   */
  channelCapability?: PosterChannelCapability
}>

export function composeNotificationRuntime(ports: NotificationCompositionPorts): void {
  // 平台事件表 + 各产品 manifest 的声明：目录只接受注入，平台不认识产品代码（契约 §2/§3）。
  const catalog = createNotificationEventCatalog({
    sources: [
      // b1：平台事件也带自己的批准段（值逐字抄自平台表）；本步目录仍读表，行为不变。
      { productId: 'platform', events: PLATFORM_NOTIFICATION_EVENTS, approval: PLATFORM_NOTIFICATION_APPROVALS },
      ...ports.notificationCatalogs
        .filter((catalog) => catalog.events.length > 0)
        .map((catalog) => ({
          productId: catalog.productId,
          events: catalog.events,
          // 批准值随声明走（契约 §7.1b）：迁移期与平台表并存，兜底仍在，行为不变。
          ...(catalog.approval === undefined ? {} : { approval: catalog.approval })
        }))
    ]
  })

  const producerOwnership = createNotificationProducerOwnership({
    manifests: ports.notificationCatalogs.map((catalog) => ({
      id: catalog.productId,
      notificationProducerClaims: catalog.producerClaims,
      notificationProducerPlatformDelivers: catalog.producerPlatformDelivers
    }))
  })
  configureNotificationRuntime({
    getSettings: async () => (await ports.getSettings()).notifications,
    producerOwnership,
    // 生产者归属的前缀是**通知命名空间**，不是产品 id（2026-12-22）：产品改名后
    // notificationNamespace 仍可能是旧前缀，认领表也按它建。取目录里的命名空间清单，
    // 不拿 manifest.id——否则新 id 的前缀对不上旧命名空间，认领会静默失效。
    productIds: ports.notificationCatalogs.map((catalog) => catalog.productId),
    clock: { now: () => new Date(), timeZone: ports.timeZone },
    getLanguage: async (): Promise<AppLanguage> => {
      const language = (await ports.getSettings()).language
      return language === 'en-US' ? 'en-US' : 'zh-CN'
    },
    catalog,
    // 装配层注入产品文案表：运行时/契约不 import 产品，平台根只按 manifest 声明的表收（契约 §3.3）。
    copy: createNotificationCopyPort({
      platform: notificationCopy,
      products: productNotificationCopyTables(ports.notificationCatalogs),
      ...(ports.jobTitle === undefined ? {} : { jobTitle: ports.jobTitle })
    }),
    ...(ports.updateSettings === undefined ? {} : { updateSettings: ports.updateSettings }),
    diagnostics: ports.diagnostics,
    ...(ports.push === undefined ? {} : { push: ports.push }),
    // 海报钩子必须**在这里也转发一次**（2026-11-23 事故）：`composeNotificationRuntimeForApp` 把它算出来
    // 传进来，这一层以前只转发 `push`，于是自动推送每期都只发正文、一条 `pushImage` 都没有，
    // 而任何单测都不会红——存进端口不等于接上运行时。
    ...(ports.pushImage === undefined ? {} : { pushImage: ports.pushImage }),
    ...(ports.getPushTargets === undefined ? {} : { getPushTargets: ports.getPushTargets }),
    ...(ports.lastDelivery === undefined ? {} : { lastDelivery: ports.lastDelivery }),
    ...(ports.resolvePushChannels === undefined ? {} : { resolvePushChannels: ports.resolvePushChannels }),
    ...(ports.channelCapability === undefined ? {} : { channelCapability: ports.channelCapability }),
  })
}


/**
 * app.ts 侧的一行装配：把设置 store 与 AppLog 适配成 runtime 需要的两个端口。
 *
 * 适配器放这里而不是 app.ts：`app.ts` 是「只减不增」的基线文件，每加一行都要先抽离。
 */
export type AppNotificationCompositionPorts = Omit<NotificationCompositionPorts, 'diagnostics' | 'resolvePushChannels' | 'notificationCatalogs'> & {
  /** 通道侧的只读投影 + 投递入口；只有 app 组合根有这两样。 */
  channels: ChannelPushPortDeps['channels']
  deliver: ChannelPushPortDeps['deliver']
  /**
   * 简报海报这一路的三样（方案 §12.1）：按记录里的 hash 取图 + 图片投递。
   * 不传 = 只发正文（回退点就在这里）；传了才写 `delivery.pushImage`。
   */
  poster?: {
    resolve: ChannelPosterPushPortDeps['resolvePoster']
    deliverImage: ChannelPosterPushPortDeps['deliverImage']
  }
  settingsStore: {
    get: () => Promise<AppSettings>
    update: (patch: Partial<AppSettings>) => Promise<unknown>
  }
  log: {
    log: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  }
}

/**
 * 表面选择写失败时留一行痕（契约 §5.5），其余设置失败照旧往上抛。
 *
 * 为什么单独包一层：读者点了勾、页面弹回原样、一声不响——那正是「点了没反应」，而这一格
 * 以前就是静默的。日志**只打组键与原因**：`surfaceSelections` 是读者自己的配置，整份打出来
 * 等于把它抄进日志。错误照旧抛回去，页面才能当场说「这次没存上」。
 */
export function withSurfaceSaveDiagnostics(input: {
  update: (patch: Partial<NotificationRuntimeSettings>) => Promise<unknown>
  log: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}): (patch: Partial<NotificationRuntimeSettings>) => Promise<void> {
  return async (patch) => {
    try {
      await input.update(patch)
    } catch (error) {
      if (patch.surfaceSelections !== undefined) {
        input.log('warn', 'notification.surface-selection-save-failed', {
          key: Object.keys(patch.surfaceSelections)[0] ?? null,
          reason: error instanceof Error ? error.message : String(error)
        })
      }
      throw error
    }
  }
}

export function composeNotificationRuntimeForApp(ports: AppNotificationCompositionPorts): void {
  /**
   * 目标通道的唯一派生（多通道方案 §5-1）：三处（主推送 / 严重度升级 / 手动重投）都读这一个函数。
   * 多通道是合法状态，这里只是把「现在能用哪些」如实交出去，不再产生任何「配置冲突」诊断。
   */
  const pushTarget = async () => resolvePushChannels(ports.channels.list())
  const push = createChannelPushPort({
    channels: ports.channels,
    deliver: ports.deliver,
    // 至多一个「看原文」；多出来的取第一个照发，但留一行痕——静默取第一个等于让写错的人永远不知道。
    diagnostics: (code, detail) => {
      ports.log.log('warn', `notification.${code}`, { ...detail })
    }
  })
  // 海报端口与正文端口**各自一个**：形态与幂等键都不同，失败也只写各自那一格。
  // 取图与投递由通道装配注册（`configureChannelPosterPushSource`）；没人注册＝这一版只发正文。
  const posterSource = ports.poster ?? getChannelPosterPushSource()
  const pushImage = posterSource === null || posterSource === undefined
    ? undefined
    : createChannelPosterPushPort({
      channels: ports.channels,
      resolvePoster: posterSource.resolve,
      deliverImage: posterSource.deliverImage
    })
  // 低频异常出口：模型调用失败与接口调用失败的报送口接到同一个运行时提交上（一天一条、次数累加）。
  // 放在装配层而不是各低层 import，避免 network / ai 反过来依赖通知层。
  configureFailureReporter((request) => {
    void getNotificationRuntime().submit(request).catch(() => undefined)
  })
  composeNotificationRuntime({
    getSettings: ports.getSettings,
    timeZone: ports.timeZone,
    manifests: ports.manifests,
    notificationCatalogs: productNotificationCatalogs,
    push,
    ...(pushImage === undefined ? {} : { pushImage }),
    resolvePushChannels: pushTarget,
    ...(ports.channelCapability === undefined ? {} : { channelCapability: ports.channelCapability }),
    getPushTargets: async () => ports.channels.listDeliveryTargets().channels,
    // 读者核对的事实：这条通道最近一次真实投递的结局（不是「有没有配好」）。
    lastDelivery: (channelId: string) => ports.channels.lastDelivery?.(channelId) ?? null,
    updateSettings: withSurfaceSaveDiagnostics({
      update: async (patch) => {
        const current = await ports.settingsStore.get()
        await ports.settingsStore.update({ notifications: { ...current.notifications, ...patch } })
      },
      log: (level, event, fields) => ports.log.log(level, event, fields)
    }),
    diagnostics: (entry) => {
      // `unclaimed-producer` 记 `info`，不是 `warn`（2026-11-07 定）。
      //
      // 它是「首次见到这个未声明生产者」的一次性提示，不是故障：平台照发（门禁在记完之后
      // `return { action: 'send' }`），S10② 要求的正是这行可查。而它按**作业 handler** 计——
      // 实测 5 天 204 条，全在 `platform.job.failed-terminal` 上（某个每 10 分钟跑一次的采集
      // 作业这类），每次启动每个 handler 一条。记成 warn 的代价不是「多了几行」，是**真的故障混在里面
      // 没人再看**。也不能靠给这些 handler 补 claim 消掉：claim 会让平台事件被让渡，P1/P2 就没人发了。
      // 提交被拒自带档位（`rejectionTraceLevel` 一处定义：代码错 `error`、正常抑制 `info`），
      // 这里只透传——档位规则不在这层重建第二份。
      const level =
        entry.level ??
        (entry.code === 'delegated' || entry.code === 'unclaimed-producer'
          ? 'info'
          : entry.code === 'persist-failed' ? 'error' : 'warn')
      const event = `notification.${entry.code}`
      // 字段透传走**唯一一份清单**（`diagnosticLogFields`）：手写一份白名单会吞掉下一个字段，
      // 线上那次 `submit-failed` 没有 `reason` 就是这么来的。清单只含闭集码、id、条数与时刻。
      ports.log.log(level, event, diagnosticLogFields(entry))
    }
  })
}

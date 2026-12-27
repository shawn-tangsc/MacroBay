import type { ChannelDeliverySkipReason } from '@platform/channels/ChannelDeliveryContracts'
import type { ProviderCategoryId } from '@platform/ai/providers/providerPresets'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type {
  ChannelRuntimeAuditCopyKey,
  ChannelRuntimeLifecycleCopyKey,
  ChannelTelegramFailureCopyKey
} from '@platform/channels/channelRuntimeAuditDescriptors'
import type { ChannelFailureCode } from '@platform/channels/ChannelManagementContracts'
import type { ChannelManagementAuditCopyKey } from '@platform/channels/channelManagementAuditActions'
import { notificationCopy } from '@platform/i18n/notificationCopy'
import { CHIEF_NAME, CHIEF_NAME_EN } from '@platform/ai/agent/roles/platformRoleNames'
import { agentHallText, type AgentHallText } from './agentHallText'

export type PlatformText = {
  brand: {
    title: string
    subtitle: string
  }
  nav: {
    /** 小道童一卦（agent 页/浮钮的读屏名，与平台固定角色名同一个词）。 */
    chief: string
    settings: string
    /** 内置首页（总览页）的菜单名。 */
    home: string
  }
  /** 壳层殿（agent-hall）的静态家具文案；数据键由产品 resolveText 解析。 */
  agentHall: AgentHallText
  /**
   * 内置首页（总览页）的壳层文案：只有「壳自己说的话」。
   * 页头标题、角色名与身份、座位、用量、工作记录、终端行都来自产品侧静态快照（数据），
   * 这里不许出现任何角色名/产品词——那是数据，不是壳的文案。
   */
  home: {
    actions: {
      /** 页头两个动作按钮。 */
      analyze: string
      generate: string
    }
    pills: {
      live: string
    }
    legend: {
      skill: string
      file: string
      eval: string
      packet: string
    }
    panels: {
      roles: string
      usage: string
      /** 「角色与岗位 · 14」里的计数后缀，参数是总数。 */
      rolesCount: string
      /** 「共 N 条」里的计数后缀，参数是条数。 */
      taskCount: string
      /** 日期分组标题后的 DSH 全天总用量标签（`· DSH 全天（全部会话 + 记忆整理）`）。 */
      dayDshLabel: string
      /** DSH 全天总用量数值（`{value} tok`）。 */
      dayDshTokens: string
      /** DSH 全天总用量读不到时的值（`读不到`）。 */
      dayDshUnavailable: string
      /** 翻更早（真实模式记录列表）。 */
      loadEarlier: string
      /** 真实模式空态：名册 0 席 / 记录 0 条。 */
      rolesEmpty: string
      tasksEmpty: string
      /** 任务列表没有任何可见任务、但被隐藏的记录里有固定角色行时的一行说明。 */
      tasksFixedRoleOnly: string
      /** 首页任务行可访问名（整行可点打开详情抽屉）。 */
      openTask: string
      /** 首页能力节点的可访问名（点击打开该能力的隐藏页）。 */
      openCapability: string
      /** 角色卡的可访问名（点击按该角色筛选任务与 zsh 流水；再点一次取消）。 */
      filterRole: string
    }
    /** 固定席位（中枢 / 对外频道）的副标题；名字来自投影 fixedRoles。 */
    fixed: {
      coordinator: string
      external: string
    }
    /** 值班条（真实模式数据来自投影 duty；读不到给「读不到」句，不编数）。 */
    duty: {
      label: string
      today: string
      last: string
      failed: string
      unreadable: string
    }
    /** 真实模式用量行（本轮不接用量读口：只保留设计原文「今日用量 —」）。 */
    usage: {
      title: string
      metaIdle: string
      metaBusy: string
    }
    status: {
      active: string
      busy: string
      done: string
      offline: string
      idle: string
    }
    /** 终端行首的动词（设计稿原样大写）；正文仍来自静态快照。 */
    terminal: {
      handoff: string
      recv: string
      sent: string
      kept: string
      channel: string
      /** 真实模式终端标题与空缓冲句。 */
      title: string
      empty: string
    }
    /** 静态快照缺值时的占位符（不是「没有」，是「这一格还没有值」）。 */
    placeholder: string
  }
  /** 全局 Agent 浮钮的四态文案：可见形态由组件画，这里只给读屏名。 */
  agentDock: {
    status: {
      starting: string
      open: string
      failed: string
    }
  }
  status: {
    productLoaded: string
    productsLoaded: string
    loading: string
    saved: string
    failed: string
  }
  /**
   * 六态统一组件（`StateView`）的句子。键固定为 `ui.state.<state>` 与
   * `ui.state.<state>.reason.<code>`：产品只选码，不拼键、不写字面量。
   */
  /**
   * 自绘标题栏的窗口按钮（Windows 走 `WindowControls`；macOS 用系统红绿灯，不读这组文案）。
   * 文案标签只作 `aria-label`/原生 tooltip，按钮图形由 SVG 画，不依赖系统图标字体。
   */
  windowChrome: {
    controls: string
    minimize: string
    maximize: string
    restore: string
    close: string
    /** 自绘菜单条的分组名（菜单项标签本身来自应用菜单，不在这里重复）。 */
    menu: string
  }
  workspace: {
    eyebrow: string
    title: string
    copy: string
    loadedProducts: string
    manifestDriven: string
    runtime: string
    preloadApi: string
    app: string
    theme: string
    node: string
    chrome: string
    tools: string
    skills: string
    agents: string
    panelActions: string
    /** 同一区域内多个面板时，标签条这组的可访问名（面板标题由注册表给，不走键）。 */
    panelTabs: string
    panelClose: string
    panelReopen: string
    panelEmbedded: string
    panelDockRight: string
    panelDockBottom: string
    panelDetach: string
    panelResetSize: string
    panelUnsupported: string
    panelFallback: string
    /** 分离窗拿不到注册表时的类型词：页面。不带序号，标题必须稳定。 */
    pageFallback: string
    panelResize: string
    panelInspector: string
    inspectorTitle: string
    inspectorDraft: string
    inspectorSelection: string
    inspectorSelect: string
    inspectorSelected: string
    panelModeUnsupported: string
    panelCapabilityMissing: string
    panelReturnToPage: string
    panelShowPanel: string
    panelCommandRejected: string
    panelCommandFailed: string
    panelHandoffUnsaved: string
    panelHandoffSensitive: string
    panelHandoffUnsupported: string
    windowHostUnavailableTitle: string
    windowHostUnavailableContext: string
    windowHostUnavailablePanel: string
    /** 读失败（通道没通/响应不可读）：面板可能仍在，与「确实没有面板」是两条结论。 */
    windowHostUnavailableUnreadable: string
    /** P1-06h（N2）：error-shell 的下一步提示（与标题/原因同样是成对 EN/ZH 键）。 */
    windowHostUnavailableHint: string
    /** P1-06h（N2）：独立窗准备期壳的专用正文（此前复用通用 loading，无法说明正在接管面板）。 */
    windowPreparingDetail: string
    windowPanelPlaceholder: string
    /** P2-02：顶部 Tab Strip / 页面宿主（A-T02/A-T08 的组件文案；EN/ZH 成对）。 */
    tabStrip: string
    tabClose: string
    tabOpenPage: string
    tabActions: string
    tabCloseOthers: string
    tabCloseRight: string
    tabReopen: string
    /** 「重开」入口不可用时的可见原因（禁用项绝不静默灰掉）。 */
    tabReopenUnavailable: string
    /** 动作在当前标签集合下不可用时的可见原因（禁用项绝不静默灰掉）。 */
    tabCloseUnavailable: string
    tabCloseOthersUnavailable: string
    tabCloseRightUnavailable: string
    /** Main 注册与 shell loader 不一致时 Tab 的兜底标签（Tab 仍必须可见可关闭）。 */
    tabPageMissing: string
    tabEmptyTitle: string
    tabEmptyHint: string
    tabCommandRejected: string
    tabCommandFailed: string
    /** 超时不是「被拒」：那次可能已经生效，所以句子不能直接让人再点一次。 */
    tabCommandTimeout: string
    /** P2-15：Tab 右键上下文菜单的「分离到新窗口」及其可见原因（禁用项绝不静默灰掉）。 */
    tabDetach: string
    tabDetachUnavailable: string
    tabDetachUnsupported: string
    tabDetachAlreadyDetached: string
    tabDetachLimitReached: string
    /**
     * 命令被拒的**逐码**说明（用户 2026-12-13：拒绝不许折叠成一句「操作被拒绝」）。
     * 每条都回答三件事：谁没做、为什么、再点一次有没有用。错误码本身永远不出给读者。
     */
    tabRejectStaleRevision: string
    tabRejectNotOwner: string
    tabRejectInvalidRequest: string
    tabRejectRegistrationMissing: string
    tabRejectTransferInProgress: string
    tabRejectMainWindowClosing: string
    tabRejectUnsupported: string
    /** P2-15：独立页面窗右上角的「回停靠到主窗口」悬浮控件。 */
    pageWindowRedock: string
    /** PLAT-40：分离面板窗顶栏的「回停靠到主窗口」入口 + 被拒/失败时的可见提示。 */
    panelWindowRedock: string
    panelWindowRedockFailed: string
    /** P2-02：草稿保护三态提示（敏感 Settings 草稿绝不进入平台 handoff）。 */
    draftGateTitle: string
    draftGateSensitive: string
    draftGateUnsaved: string
    draftGateSave: string
    draftGateDiscard: string
    draftGateCancel: string
    draftGateSaveFailed: string
    draftGateHint: string
  }
  settings: {
    modelService: string
    assistantLibrary: string
    /** 设置 › AI 角色：花名册角色的重置入口。 */
    aiRoles: string
    webSearch: string
    storageAndCache: string
    taskAutomation: string
    /** 设置 → 本机 MCP 的导航名（正文在 settings/local-mcp）。 */
    localMcp: string
    basicSettings: string
    /** 启动时设置文件读不到：主句（只说事实，不说"已恢复"）。 */
    settingsFileUnreadable: string
    /** 横幅上的动作：再读一次设置文件。 */
    settingsFileRetry: string
    /** 第二行：副本路径（可复制）。拿不到路径时必须用 `settingsFileCopyMissing`。 */
    settingsFileCopyKept: (path: string) => string
    settingsFileCopyMissing: string
    /** 危险区：显式重建设置文件（不可逆，单独放底部）。 */
    settingsReset: string
    settingsResetConfirmTitle: string
    settingsResetConfirmBody: string
    settingsResetConfirm: string
    settingsResetCancel: string
    notifications: string
    channels: string
    channelCreate: string
    channelRefresh: string
    channelPlanned: string
    channelRunning: string
    channelDisable: string
    channelRestart: string
    channelCredentialConfigured: string
    channelCredentialMissing: string
    channelCredentialUnavailable: string
    channelSaveCredential: string
    channelNoInstances: string
    /** 刷新失败但列表还在时那一句：说的是「这是旧的」，不是「读不到」。 */
    channelStaleNotice: string
    /** 右栏详情刷新失败时的两句话之一：数据是旧的，不是没有。 */
    channelDetailsStaleNotice: string
    channelName: string
    channelAgentId: string
    channelCredential: string
    channelTokenInfoAria: string
    channelAllowedChatsInfoAria: string
    channelAppCredential: string
    channelLarkAppId: string
    channelLarkAppSecret: string
    channelQqAppId: string
    channelQqClientSecret: string
    channelDiscordBotToken: string
    channelWechatEnrollment: string
    channelDelete: string
    channelUpdate: string
    channelEnable: string
    channelEnableBlocked: string
    channelAdapterUnavailable: string
    channelDeleteConfirm: string
    channelCancel: string
    channelRuntimeLifecycle: string
    /**
     * 「标签: 值」里的值，小写，例如 `Runtime: not running`。
     * 与 `channelNotRunning` 的区别是排版位置，不是含义——两个键说的同一个状态，不要合并。
     */
    channelRuntimeMissing: string
    /**
     * 独立成句的状态词（药丸用），句首大写 `Not running`。
     * 与 `channelRuntimeMissing` 的区别是排版位置，不是含义——两个键说的同一个状态，不要合并。
     */
    channelNotRunning: string
    channelOperationFailed: string
    channelCatalogStatus: Record<'planned' | 'blocked' | 'supported', string>
    /** What each adapter is missing, so a blocked row says why instead of only saying blocked. */
    channelCatalogReason: Record<'supported' | 'planned' | 'blockedImplemented' | 'blockedUnimplemented', string>
    channelConversationKind: Record<'direct' | 'group' | 'channel', string>
    channelState: Record<'credential-missing' | 'configuration-ready' | 'disabled' | 'deleting' | 'runtime-ready', string>
    /** 频道设置页：平台显示名（列表与标题两处都读它，不各写一份）。 */
    /** 「＋ 添加」按钮。 */
    channelAdd: string
    /** 每个平台的一句话用途（标题下方那一行）。按平台取，不许拿一个平台的句子套另一个。 */
    channelPlatformPurpose: Record<'telegram' | 'feishu' | 'qq' | 'wechat' | 'discord' | 'slack', string>
    /** 没接入的平台点进去只写这一句，不画添加按钮、不带红字。 */
    channelUnsupportedPane: string
    /** 适配器在、但还没通过真机验收：说清缺什么，不画添加按钮。 */
    channelNeedsEvidence: string
    /** 启用不再要求先交验收记录：点一下，应用现场检查连接。 */
    channelEnableSelfCheckHint: string
    /**
     * 失败原因表（启用自检 + 新建/编辑/删除 + 运行时启动共用）：码 → 大白话，不出现内部码。
     *
     * 键的类型是平台那份闭集（`CHANNEL_FAILURE_CODES`）：**少一个就编译不过**。
     * 上一版用 `Record<string, string>`，漏了新码也一路绿，用户看到的是「暂时说不出具体原因」。
     */
    /**
     * 凭据字段名：键来自适配器描述符的 `credentialFields`。界面按它逐项渲染输入框，
     * **不按平台写 if**——多字段凭据（Slack/QQ/飞书）与单字段（Telegram/Discord）走同一段逻辑。
     */
    channelCredentialField: Readonly<Record<'bot_token' | 'app_token' | 'app_id' | 'client_secret' | 'app_secret', string>>
    /** 必填项为空时挂在**该行**下面的句子，`{field}` 替换成字段名。 */
    channelCredentialFieldRequired: string
    channelFailureReason: Readonly<Record<ChannelFailureCode, string>>
    /** 启用/自检这条路上表里没有的码：说「没通过、说不出具体原因」，不把空值包装成解释。 */
    channelFailureReasonUnknown: string
    /** 其它操作（新建、编辑、删除、启停）上表里没有的码：同一件事，换个说法。 */
    channelOperationFailedUnknown: string
    /** 行内四个动作的读屏名与提示。 */
    channelLogs: string
    channelEdit: string
    /** Token 占位：整个字段只有星号，不露任何真值字符。 */
    channelTokenMask: string
    /** **没有凭据时不许写星号**：星号会被读成「有值但看不见」，那是在替空值发言。 */
    channelTokenNone: string
    /** 编辑弹层顶部：还没有凭据时的那一句（不是「当前已存」）。 */
    channelTokenCurrentNone: string
    /** 还没有凭据时输入框下面的提示：「留空＝不修改」在这里是假话。 */
    channelTokenEnterHint: string
    /** 正在输入的新 Token 可以临时看一眼（旧值永不可见、不可复制）。 */
    channelTokenVisibility: string
    /** `unavailable` 档：**存过但读不出来**，与「从来没存」是两件事，必须两句话。 */
    channelTokenUnavailable: string
    channelTokenUnavailableHint: string
    channelTokenVisibleHint: string
    /** 日志面板在没有数据源时的唯一一句话。 */
    channelLogsEmpty: string
    /** 启用开关的读屏名（开/关各一句，读屏要能说出拨动后的结果）。 */
    channelEnableSwitch: string
    /** 「曾被『只允许一条』规则自动停用」那一行：句 + 行内启用 + ⓘ（原型 2026-11-13）。 */
    channelAutoDisabledNotice: string
    channelAutoDisabledEnable: string
    channelAutoDisabledInfo: string
    channelAutoDisabledInfoAria: string
    /** 启用失败：`{reason}` 是一句人话原因；原因码另收在折叠里。 */
    channelAutoDisabledEnableFailed: string
    channelAutoDisabledReasonCode: string
    /** 行内的「发送测试消息」：真发一次，回执三态就地显示。 */
    channelTestSend: string
    /** 行内的「查看这个频道的会话」：跳到这条频道绑定的助手，再打开那条会话。 */
    channelOpenConversation: string
    /** 「查看会话」打不开时的一句：两种原因都收在这一句里，不假装知道是哪一种。 */
    channelOpenConversationFailed: string
    /** 会话列表这次读不到：与「确实没有会话」是两件事——入口换成重试图标，这句进悬停与读屏。 */
    channelConversationUnreadable: string
    /** 重试还读不到：给一次 toast，入口保持可重试。 */
    channelConversationUnreadableAgain: string
    /** toast 上的重试动作。 */
    channelConversationRetry: string
    channelTestMessageBody: string
    channelTestAccepted: string
    channelTestUnconfirmed: string
    channelTestNotReady: string
    channelTestNoTarget: string
    channelTestAmbiguousTarget: string
    channelTestRejected: string
    /** 编辑弹层的字段标签；新建与编辑共用同一套。 */
    channelFieldAllowedChats: string
    /** 编辑弹层里 Token：旧值不可读；留空表示不修改，输入新值表示整串替换。 */
    channelTokenReadOnly: string
    channelTokenReplaceHint: string
    /** 编辑弹层顶部：当前已存的掩码 + 最近更新时间，用来确认「改没改成功」。 */
    channelTokenCurrent: string
    /** 保存次数（revision）：合法且不会说谎，别写成时间。 */
    channelTokenRevision: string
    /** 保存凭据后回读确认：没存上、没填、读不到，三句话三个意思，都不能说成「保存成功」。 */
    channelCredentialRequired: string
    channelCredentialSaveFailed: string
    channelCredentialUnverified: string
    /** 新建成功但 Token 没落库：先说频道已经建好，免得用户以为要再点一次「创建」。 */
    channelCreatedWithoutCredential: string
    /** 允许的会话 ID：留空在「没有显式名单」的频道上等于允许所有，风险句要整块可见。 */
    channelAllowedChatsHint: string
    channelAllowedChatsRisk: string
    /** 列表为空、且这个频道确实没有显式名单：当前状态就是「允许所有」。 */
    channelAllowedChatsAll: string
    /** 列表为空、但这个频道已有显式名单：留空不等于允许所有。 */
    channelAllowedChatsPolicies: string
    /** 判不出来：写「未知」，不许默认成其中一种。 */
    channelAllowedChatsUnknown: string
    /** 左侧设置导航的分组标题（模型与助手 / 系统与数据 / 通知与频道 / 其他）。 */
    settingsNavGroupModels: string
    settingsNavGroupSystem: string
    settingsNavGroupNotify: string
    settingsNavGroupOther: string
    /** 日志面板：一条记录的三种类别，正文必须带前缀，读者一眼能分。 */
    channelLogsTitle: string
    channelLogsCopy: string
    channelLogsCopied: string
    channelLogsRetry: string
    channelLogsEmptyTitle: string
    channelLogsEmptyHint: string
    channelLogsReadFailed: string
    channelLogsReadFailedHint: string
    channelLogsFooter: string
    /** 记录范围那颗 ⓘ 的读屏名。 */
    channelLogsFooterInfo: string
    /** 面板标题下那一行：时间口径声明；时区由 `formatShellTimeZoneLabel` 算，不写死。 */
    channelLogsTimeZone: string
    /** 闭集里查不到的码：只写这一句，原始码不上屏。 */
    channelLogsUnknownCode: string
    channelLogOperationPrefix: string
    /** 启用失败那一行不写「启用了推送」：改成这个前缀 + 同一套原因人话，日志里能追到「为什么没开」。 */
    channelLogEnableFailedPrefix: string
    channelLogRuntimePrefix: string
    /** 起停不算异常：单独一个「运行：」前缀。 */
    channelLogLifecyclePrefix: string
    channelLogDeliveryPrefix: string
    /** 「交出去了、没拿到回执」不是失败：单独一类前缀，别并入「发送失败」。 */
    channelLogUncertainPrefix: string
    /** 「被规则挡下」：不是故障，也不确定——单独一类前缀，别和「发送失败：」混。 */
    channelLogByRulePrefix: string
    /** 闭集：动作码 → 人话。查不到走 `channelLogsUnknownCode`。 */
    channelLogActionText: Readonly<Record<ChannelManagementAuditCopyKey, string>>
    channelLogRuntimeText: Readonly<Record<ChannelRuntimeAuditCopyKey, string>>
    channelLogLifecycleText: Readonly<Record<ChannelRuntimeLifecycleCopyKey, string>>
    /** 镜像来的 Telegram 运行失败：九条以内，全部可读，不出现平台术语。 */
    channelLogTelegramFailureText: Readonly<Record<ChannelTelegramFailureCopyKey, string>>
    channelLogDeliveryText: Readonly<Record<string, string>> & { unknownAfterSend: string }
  }
  taskAutomation: {
    title: string
    subtitle: string
    refresh: string
    retry: string
    emptyValue: string
    deliveryHealth: string
    healthUpdated: (time: string) => string
    healthEmpty: string
    scheduledTaskDelivery: string
    resourceJobRuns: string
    resourceJobRunsEmpty: string
    healthScopeNote: string
    myTasks: string
    columns: {
      name: string
      status: string
      schedule: string
      nextRun: string
      lastResult: string
      actions: string
      source: string
      registration: string
      lastRun: string
    }
    all: string
    searchTasks: string
    tasksLoading: string
    tasksLoadFailed: string
    loadMore: string
    filterEmpty: string
    clearFilters: string
    emptyTasksBody: string
    status: Record<'active' | 'paused' | 'completed', string>
    outcome: Record<'success' | 'failed' | 'skipped' | 'never', string>
    /** Store this state instead of "never": a failed read must not look like a task that never ran. */
    runUnreadable: string
    details: string
    collapse: string
    taskDeliveryHealth: string
    recentChanges: string
    noChanges: string
    delivered: string
    failed: string
    pending: string
    skipped: string
    unknown: string
    /** 跳过原因必须解释成人话：每个码对应一个不同的用户动作。 */
    deliverySkipReason: Record<ChannelDeliverySkipReason, string>
    deliverySkipReasonUnrecorded: (count: number) => string
    auditAccepted: string
    auditRejected: string
    auditAction: Record<'create' | 'update' | 'pause' | 'resume' | 'delete' | 'run-now' | 'cancel-run' | 'runtime-transition' | 'channel-delete-cleanup', string>
    resourceJobs: string
    resourceLoading: string
    resourceLoadFailed: string
    resourceBridgeMissing: string
    resourceLoadTimeout: string
    resourceEmptyBody: string
    resourceNote: string
    allSources: string
    allStatuses: string
    platform: string
    product: string
    registered: string
    notRegistered: string
    resourceCount: (total: number, filtered: number) => string
    resourceCountWithPage: (total: number, filtered: number, page: number, pages: number) => string
    resourcePageSize: string
    resourcePrevPage: string
    resourceNextPage: string
    resourcePageIndicator: (page: number, pages: number) => string
    schedule: {
      everySeconds: (count: number) => string
      everyMinutes: (count: number) => string
      everyHours: (count: number) => string
      cron: (expression: string) => string
      onceAt: (time: string) => string
      manual: string
      startup: string
      event: (topic: string) => string
    }
    policy: string
    balanced: string
    conservative: string
    policyCurrent: string
    policyExplanation: string
    policyConcurrencyLimit: string
    policyConcurrencyValue: (count: number) => string
    policyMinInterval: string
    policyTimeout: string
    policyTimeoutValue: (minutes: number) => string
    policyLoading: string
    policyLoadFailed: string
    policyEmptyNote: string
  }
  assistants: {
    title: string
    assistants: string
    topics: string
    addAssistant: string
    newTopic: string
    noAssistant: string
    noTopics: string
    /** 清除话题但还没选话题时的一句引导。 */
    topicRequiredHint: string
    defaultAssistant: string
    selectTopic: string
    emptyChat: string
    startConversation: string
    inputPlaceholder: string
    send: string
    stop: string
    streaming: string
    /** PLAT-63 第二阶段 B：composer 的图像生成入口与小面板。 */
    imageGenerate: string
    imageGenerateTooltipDisabled: string
    /** 未配置图像端点时的回执：带下一步（去模型服务配置），不是悬停提示。 */
    imageEndpointMissingHint: string
    imagePromptPlaceholder: string
    imageSize: string
    imageCount: string
    imageGenerateAction: string
    imageGenerating: string
    imageDownload: string
    imagePreview: string
    /** 图消息下方「发到频道」这一组：动作、进行中、成功与逐类失败。 */
    imageSendToChannel: string
    imageSending: string
    imageSent: string
    /** 只发图片那次成功：与普通成功分开说，别让读者以为说明也发出去了。 */
    imageSentBare: string
    imageSendBare: string
    imageSendCaptionTooLong: string
    imageSendTooLarge: string
    imageSendUnsupported: string
    imageSendHostUnavailable: string
    imageSendUnconfirmed: string
    imageSendFailed: string
    imagePromptRequired: string
    imageFailureInvalidCount: string
    imageFailureInvalidSize: string
    imageFailureTooLarge: string
    imageFailureNoEndpoint: string
    imageFailureInvalidRequest: string
    imageFailureModelNotFound: string
    imageFailureInvalidResponse: string
    /** T3：图像编辑入口与原图来源。 */
    imageEdit: string
    imageEditTooltipDisabled: string
    imageEditPromptPlaceholder: string
    imageEditAction: string
    imageEditSourceTitle: string
    imageEditSourceSession: string
    imageEditSourceUpload: string
    imageEditSourceRequired: string
    imageEditGenerating: string
    imageFailureSourceTooLarge: string
    imageFailureSourceTypeUnsupported: string
    imageFailureSourceMissing: string
    imageFailureTopicMissing: string
    pendingMessage: string
    generationStopped: string
    modelNotReady: string
    hideTopics: string
    showTopics: string
    deleteMessage: string
    copyMessage: string
    editMessage: string
    regenerate: string
    resendEdited: string
    deleteConversation: string
    deleteConversationConfirm: (name: string) => string
    moreConversationActions: string
    conversationOperationFailed: string
    /** PLAT-74：模型生命周期失败的真实结论（替代笼统的「请重试」）。 */
    modelRetired: string
    modelNotActivated: string
    modelNotFound: string
    cancel: string
    previousSibling: string
    nextSibling: string
    siblingIndex: string
    searchTopic: string
    searchResults: string
    assistantSettings: string
    saveSettings: string
    assistantName: string
    assistantPrompt: string
    /** 设置抽屉不再重复选模型：模型统一在助手页顶部选择器切换。 */
    modelSwitchHint: string
    /** 模型切换那颗 ⓘ 的读屏名。 */
    modelSwitchHintInfo: string
    enableTemperature: string
    temperature: string
    streamOutput: string
    mcpMode: string
    mcpDisabled: string
    mcpAuto: string
    mcpManual: string
    /** 助手侧 MCP 执行未接入：此设置暂不生效，只保留已存的值。 */
    mcpModeUnavailableHint: string
    enableWebSearch: string
    webSearchHint: string
    webSearchHintInfo: string
    comingSoon: string
    mentionedModels: string
    /** 提及选择器不可用时的回执：带下一步（先选模型）。 */
    mentionedModelsMissingHint: string
    webSearchCardTitle: string
    webFetchCardTitle: string
    webSearchSources: string
    webSearchRunning: string
    webSearchFailed: string
    openSource: string
    newAssistantName: (count: number) => string
    clearMentionedModels: string
    mentionedModelSelection: (count: number) => string
    inputbarTools: Record<
      'attachment' | 'new-topic' | 'clear-topic' | 'quick-panel' | 'mcp-tools' | 'web-search' | 'context-source',
      string
    >
    library: {
      title: string
      searchPlaceholder: string
      importExternal: string
      manageAssistants: string
      createAssistant: string
      install: string
      installed: string
      updateAvailable: string
      sourcePlatform: string
      sourceProduct: (name: string) => string
      productGroupsTitle: string
      /** 产品助手分组的兜底名：产品摘要里没有名字时用它，**绝不用 productId**（契约 v2.41 第三档）。 */
      productGroupFallback: string
      detailPromptTitle: string
      addToAssistant: string
      emptyTitle: string
      emptyDescription: string
      importTitle: string
      importJson: string
      importJsonPlaceholder: string
      importFile: string
      importClipboard: string
      importUrlDisabled: string
      importSubmit: string
      importSuccess: (count: number) => string
      importFailed: string
      createTitle: string
      icon: string
      name: string
      namePlaceholder: string
      prompt: string
      promptPlaceholder: string
      promptGenerate: string
      /** 提示词生成还没上线时点了按钮的回执。 */
      promptGenerateComingSoon: string
      tokenCount: (count: number) => string
      knowledgeBase: string
      knowledgeBaseDisabled: string
      cancel: string
      create: string
      required: string
      created: string
      installedMessage: string
      groups: Record<
        | 'mine'
        | 'featured'
        | 'career'
        | 'business'
        | 'tools'
        | 'language'
        | 'office'
        | 'general'
        | 'writing'
        | 'programming'
        | 'emotional'
        | 'education'
        | 'creative'
        | 'academic'
        | 'design'
        | 'art'
        | 'entertainment'
        | 'life'
        | 'medical'
        | 'game'
        | 'translation',
        string
      >
    }
  }
  models: {
    providerList: string
    providerDetail: string
    addProvider: string
    searchProvider: string
    searchProviderPlaceholder: string
    addProviderAction: string
    addProviderName: string
    addProviderNamePlaceholder: string
    addProviderKey: string
    addProviderKeyPlaceholder: string
    addProviderOpenAiBase: string
    addProviderAnthropicBase: string
    addProviderBasePlaceholder: string
    addProviderPreset: string
    addProviderPresetPlaceholder: string
    addProviderDuplicate: (name: string) => string
    addProviderInvalidBase: string
    removeProviderConfirm: (name: string) => string
    providerContextOpen: string
    providerContextEnable: string
    providerContextDisable: string
    providerContextDelete: string
    providerContextSystem: string
    systemProviderCannotDelete: string
    noMatchedProviders: string
    noMatchedModels: string
    systemProvider: string
    customProvider: string
    systemProviderHint: string
    noProviders: string
    /** 刷新失败、上一次的列表还在（台账 §25 的第 ③ 种处境）。 */
    providersStaleNotice: string
    apiKey: string
    apiKeyPlaceholder: string
    savedApiKeyPlaceholder: string
    savedApiKeyMaskHint: string
    revealApiKeyFailed: string
    getApiKey: string
    modelCatalog: string
    multipleApiKeysHint: string
    showApiKey: string
    hideApiKey: string
    enabled: string
    providerEnabled: string
    providerDisabled: string
    /** PLAT-62：左栏供应商分组名称（组顺序由 PROVIDER_CATEGORY_ORDER 固定）。 */
    providerCategories: Record<ProviderCategoryId, string>
    /** PLAT-62：左栏顶部「已启用」置顶分组标题。 */
    enabledProviders: string
    /** 左栏「推荐」分组标题（已启用之后、分类组之前）。 */
    recommendedProviders: string
    /** PLAT-62 追加：行内可达性标签（未收录按 direct）。 */
    reachabilityDirect: string
    reachabilityProxy: string
    /** PLAT-62 追加：proxy 供应商详情页说明（仅中文界面渲染）。 */
    mainlandProxyNotice: string
    collapseProviderGroup: string
    expandProviderGroup: string
    apiEndpoint: string
    agentRuntimeCompatibility: string
    saveProvider: string
    removeProvider: string
    testConnection: string
    /** PLAT-61：右上角唯一启用开关的 title（点一下立即生效）。 */
    enableSwitchTitle: string
    /** PLAT-61：品牌块「供应商控制台」胶囊按钮。 */
    providerConsole: string
    /** PLAT-81：品牌块单行 meta（host · 分类 · N 个模型 · 可达性），由渲染层拼装。 */
    providerMetaLine: (host: string, category: string) => string
    /** PLAT-81：品牌块 `⋯` 次要操作菜单的 aria-label。 */
    providerMoreActions: string
    /** PLAT-61：分区右上角高级入口。 */
    advancedSettings: string
    /** PLAT-61：密钥辅助行左侧链接（本地化文案，URL 来自 preset 的 `websites.apiKey`）。 */
    getApiKeyHere: string
    getKeyFromConsole: string
    anthropicEndpoint: string
    openAiEndpoint: string
    anthropicPreviewLabel: string
    chatPreviewLabel: string
    endpointOverride: string
    endpointOverrideRisk: string
    endpointNotSet: string
    fetchModelList: string
    /** PLAT-72：「清空模型」按钮 + 二次确认（模型区工具条，danger）。 */
    clearModels: string
    clearModelsConfirmTitle: string
    clearModelsConfirmBody: (count: number) => string
    /** PLAT-75：顶部「在用模型已下线」提示与「更换模型」入口。 */
    inUseModelRetired: (model: string) => string
    /** 模型名之间的分隔符：中英不同，不许在组件里写死顿号。 */
    modelNameListSeparator: string
    /** 「今天确认 / N 天前确认」：结论是旧的时候，用户要知道它有多旧。 */
    inUseModelRetiredCheckedAt: (days: number) => string
    /** 超过 3 天没有再确认：措辞从「已下线」降级成「上次检查时不可用」。 */
    inUseModelRetiredStale: (model: string, days: number) => string
    changeModel: string
    modelSearch: string
    /** PLAT-62 追加：模型区「智能体（Anthropic messages）」徽标与筛选。 */
    modelFilterAll: string
    modelFilterMessages: string
    modelFilterUnknownHint: string
    /** PLAT-82：本会话检测结果的只读状态（不落库，刷新即消失）。 */
    detectionStatusLabel: (status: 'testing' | 'ok' | 'failed' | 'skipped' | 'cancelled') => string
    /** 行内「失败：原因 / 跳过：原因」（原因经 `probeReasonLabel` / `probeSkipReasonLabel`）。 */
    detectionFailedWithReason: (reason: string) => string
    detectionSkippedWithReason: (reason: string) => string
    /** PLAT-82：模型行来源说明（与 `data-model-protocol-failed` 同一提示）。 */
    detectionProtocolFailedTitle: (protocols: string) => string
    /**
     * PLAT-82：行内**协议 chip** 的 title = `协议名 · 来源`。
     * 来源只有两种：厂商逐条声明 / 仅按默认端点（模型协议）推断。
     */
    modelProtocolChipTitle: (protocol: string, source: string) => string
    /** 本次检测失败（非厂商声明）的协议 chip 文案。 */
    modelProtocolChipThisRunFailed: (protocol: string, reason: string, source: string) => string
    /** 协议 chip 来源：厂商声明过。 */
    modelProtocolSourceDeclared: string
    /** 协议 chip 来源：只是按默认端点 / 模型协议并入，厂商没有逐条声明。 */
    modelProtocolSourceEndpoint: string
    /** 协议 chip 来源：我们自己实测通过（检测证据，已落库）。 */
    modelProtocolSourceProbe: string
    /** PLAT-82：行内状态追加的协议摘要（`协议 2/2` = 通/总数）。 */
    detectionProtocolCount: (passed: number, total: number) => string
    /** 逐协议明细里，复用联通性结论的协议后缀。 */
    detectionProtocolReusedBadge: string
    /** PLAT-82：两个可多选检测模式 + 进度 + 停止。 */
    detectModels: string
    /** 标题下方一行：本次会检测多少个模型。 */
    detectModelsCount: (count: number) => string
    detectModelsWarning: string
    /** 警告下方更小的一行：结果只在本会话可见。 */
    detectSessionOnly: string
    detectModeConnectivity: string
    detectModeConnectivityHint: string
    /** 卡片第二行：这个检测项覆盖哪些模型。 */
    detectModeConnectivityScope: string
    detectModeProtocol: string
    detectModeProtocolHint: string
    detectModeProtocolScope: string
    /** PLAT-82：供应商只有一条协议通道时的说明（避免"以为测了 4 条"）。 */
    detectProtocolSingleChannel: string
    /** 弹窗协议汇总：全部通过 / M 项不通（M=0 走前一个 key）。 */
    detectProtocolSummaryPassed: (models: number) => string
    detectProtocolSummaryFailed: (models: number, failed: number) => string
    detectModeRequired: string
    detectProgressTitle: string
    detectProgress: (done: number, total: number) => string
    /** 运行中主按钮文案（「检测中 x/y」）。 */
    detectStartRunning: (done: number, total: number) => string
    detectStart: string
    detectStop: string
    detectStopped: string
    detectClose: string
    /** 落库的「上次检测」结论：行内短词 + title 明细。 */
    modelAvailabilityOk: string
    modelAvailabilityFailed: string
    /** 配置变过、结论不再适用。 */
    modelAvailabilityStale: string
    modelAvailabilityStaleHint: string
    /** 从未检测过（模型选择器里的灰圈）。 */
    modelAvailabilityNeverChecked: string
    modelAvailabilityFailedWithReason: (reason: string) => string
    modelAvailabilityCheckedAt: (status: string, checkedAt: string) => string
    /** 一次检测 run 结束后的汇总（成功 / 失败 / 跳过）。 */
    detectionRunSummary: (ok: number, failed: number, skipped: number) => string
    providerNames: Record<string, string>
    /** 供应商没有名字时的兜底说法：**绝不用 providerId**（契约 v2.41 第三档；id 是我们生成的 `provider-<时间戳>`）。 */
    providerFallback: string
    modelRetiredTag: string
    /** 供应商详情顶部：模型列表完全不返回协议支持。 */
    protocolNoticeNone: (provider: string) => string
    protocolNoticeDismiss: string
    copyModelId: string
    /** API Key 的复制入口读屏名：掩码态与明文态都在（2026-11-01 拍板「展开后允许复制」）。 */
    copyApiKey: string
    copied: string
    nonChatModelHint: string
    modelDiscountBadge: string
    apiAddress: string
    /** PLAT-81：摘要态没有任何已启用端点时的文案。 */
    endpointNotConfigured: string
    /**
     * T4/T5：默认端点标记 —— 当前默认端点显示灰色「默认」徽章，其余已配置的聊天端点
     * 显示「设为默认」按钮；模型没声明协议时跟随默认端点。
     */
    endpointDefaultBadge: string
    endpointSetDefault: string
    endpointAdd: string
    /** 端点行的删除按钮（aria-label）与只剩一个端点时的禁用提示。 */
    endpointDelete: string
    endpointKeepAtLeastOne: string
    /**
     * T4/T5：「API 地址」摘要标签 = **端点种类**（不是笼统的协议名）：
     * `Chat`（chat/completions）/ `Responses` / `Anthropic Messages` / `Gemini 原生`。
     */
    endpointKindChat: string
    endpointKindResponses: string
    endpointKindMessages: string
    endpointKindGemini: string
    /** 端点输入框下方的「实际请求」预览（存 base、代码拼叶子）。 */
    endpointActualRequestLabel: (url: string) => string
    /** Gemini 原生端点：主机名占位与说明（不能填中转站 base）。 */
    endpointGeminiHostPlaceholder: string
    endpointGeminiHostHint: string
    /** 请求配置抽屉的三个区块标题（聊天端点 / 图像 / 自定义请求头）。 */
    requestConfigChatEndpoints: string
    requestConfigImageEndpoints: string
    requestConfigImageGenerationHint: string
    requestConfigImageEditHint: string
    requestConfigImageBasePlaceholder: string
    overwrite: string
    requestConfig: string
    requestConfigAddEndpoint: string
    requestConfigResponses: string
    requestConfigGemini: string
    /** PLAT-66：protocol=gemini 时「API 地址」主行标签（主端点就是原生协议）。 */
    requestConfigGeminiNative: string
    requestConfigImageGeneration: string
    requestConfigImageEdit: string
    requestConfigAnthropicEndpoint: string
    endpointTestAvailable: string
    endpointTestExistsParamError: string
    endpointTestExistsAuthFailed: string
    endpointTestExists: string
    endpointTestMissing: string
    endpointTestUnreachable: string
    endpointTestNoModel: string
    endpointTestUnsupported: string
    requestConfigBaseRequired: string
    close: string
    modelCostTitle: (context: string, input: string, output: string, cacheRead: string | null, currency: string) => string
    probeReasonModelNotActivated: string
    probeReasonTimeout: string
    probeReasonAuth: string
    probeReasonRateLimit: string
    probeReasonBalance: string
    probeReasonNetwork: string
    probeReasonHttp4xx: string
    probeReasonHttp5xx: string
    probeReasonOther: string
    probeReasonEndpointUnsupported: string
    probeReasonEndpointMissing: string
    probeReasonNetworkError: string
    probeReasonCancelled: string
    probeSkipNonTextGeneration: string
    probeSkipProviderDisabled: string
    probeSkipNotChatModel: string
    probeSkipProtocolNotConfigured: string
    /** 模型行内「失败」的短原因：≤12 字、一行放得下（行内不许省略，因为行里没有详情入口）。 */
    detectionReasonShortNotActivated: string
    detectionReasonShortModelNotFound: string
    detectionReasonShortRetired: string
    detectionReasonShortNoChannel: string
    detectionReasonShortMissingKey: string
    typeAll: string
    /** 模型类型筛选这组按钮的可访问名。 */
    typeFilterLabel: string
    /** 价格筛选：免费 + 折扣模型（不是模型类型，但和类型 pill 同一行）。 */
    typeDeal: string
    typeText: string
    typeImage: string
    typeEmbedding: string
    typeRerank: string
    typeSpeech: string
    typeTranscription: string
    typeOcr: string
    typeVideo: string
    typeVision: string
    typeReasoning: string
    capabilityToolsTitle: string
    /** PLAT-77：能力来源没有上游声明标记时的说明后缀。 */
    capabilitySourceInferred: string
    /** PLAT-77：OpenAI Responses 协议支持。 */
    capabilityResponsesTitle: string

    /** PLAT-77：协议筛选（与模型类型正交的第二维度）。 */
    protocolAnthropic: string
    protocolResponses: string
    /** PLAT-81：协议筛选 pill 的短文案（4 个，恰好 4 个 pill，没有「全部协议」项）。 */
    protocolFilterChat: string
    protocolFilterResponses: string
    protocolFilterMessages: string
    protocolFilterGemini: string
    capabilityReasoningTitle: string
    capabilityVisionTitle: string
    capabilityEmbeddingTitle: string
    capabilityImageTitle: string
    capabilityVideoTitle: string
    capabilityRerankTitle: string
    capabilitySpeechTitle: string
    capabilityTranscriptionTitle: string
    capabilityOcrTitle: string
    modelsHeading: string
    /** PLAT-81：模型工具条筛选漏斗按钮（折叠/展开 pill 筛选行）。 */
    showModelFilters: string
    hideModelFilters: string
    cancel: string
    selectAll: string
    deselectAll: string
    /** 标准化模型选择器（`shell/components/ModelPicker`）：三处下拉 + `@` 面板共用同一组文案。 */
    pickerSearchPlaceholder: string
    pickerSelectModel: string
    pickerClearSelection: string
    pickerFilters: string
    /** 分类筛选组的可访问名（`FilterChipGroup` 的 aria-label）。 */
    pickerFilterCategories: string
    /** 协议筛选组的可访问名。 */
    pickerFilterProtocols: string
    pickerClearFilters: string
    pickerFilteredCount: (count: number) => string
    pickerCategoryVision: string
    pickerCategoryAudio: string
    pickerCategoryVideo: string
    pickerCategoryReasoning: string
    pickerCategoryTools: string
    pickerCategoryDeal: string
    /** 选择器列表里的价格标签；免费复用 `modelFreeTag`。 */
    pickerTagDiscount: string
    pickerEmptyNoModels: string
    pickerEmptyNoMatch: string
    /** 智能体入口没有任何 messages 模型时的空态。 */
    pickerEmptyNoMessages: string
    pickerEmptyNoMessagesHint: string
    /** 绘画入口没有任何图像生成模型时的空态。 */
    pickerEmptyNoImage: string
    pickerEmptyNoImageHint: string
    /** 有候选但全被「已下线」过滤掉。 */
    pickerEmptyRetiredOnly: string
    pickerConfigureCustomModel: string
    /** 已保存的值不满足 messages 约束：保留回显 + 建议更换（不清空）。 */
    pickerMessagesHint: (model: string) => string
    /** 已保存的值不是图像模型：同上。 */
    pickerImageHint: (model: string) => string
    /** 其余不满足约束的旧值：同上。 */
    pickerConstraintHint: (model: string) => string
    /** 已保存的值属于已停用厂商：回显 + 提示，不静默清空。 */
    pickerProviderDisabledHint: (model: string) => string
      connectionCheckTitle: string
      connectionCheckModel: string
      connectionCheckApiKey: string
      connectionCheckStart: string
      connectionCheckOrdinaryChat: string
      /** PLAT-63 第二阶段 A：Gemini 原生端点 lane 标题。 */
      connectionCheckGeminiNative: string
      connectionCheckDirect: string
      connectionCheckGateway: string
      connectionCheckFinal: string
      connectionCheckAgentReady: string
      connectionCheckAgentNotReady: string
      connectionCheckAgentMixed: string
      /** PLAT-62：智能体结论只看 Claude Code 直连/网关；普通聊天另给「助手可用」说明。 */
      connectionCheckAgentUsableDirect: string
      connectionCheckAgentUsableGateway: string
      connectionCheckAssistantUsable: string
      connectionCheckGatewayRequired: string
      connectionCheckProbeTimeout: string
      connectionCheckAgentUnconfirmedTimeout: string
      connectionCheckOptionalRuntimeDisabled: string
      connectionCheckOptionalGatewayDisabled: string
      connectionSucceeded: string
      connectionFailed: string
      connectionReady: string
      connectionNeedsConfig: string
      noChatModelForConnectionCheck: string
      connectionCheckProviderStatus: string
      connectionCheckStatusEnabled: string
      connectionCheckStatusDisabled: string
      connectionCheckEnableProvider: string
      connectionCheckDetailPrefix: string
      connectionCheckIrrelevantHint: string
      connectionCheckReasonProviderDisabled: string
      connectionCheckReasonMissingApiKey: string
      connectionCheckReasonUnauthorized: string
      connectionCheckReasonDns: string
      connectionCheckReasonRefused: string
      connectionCheckReasonTimeout: string
      connectionCheckReasonTls: string
      connectionCheckReasonProxy: string
      connectionCheckReasonModelNotFound: string
      connectionCheckReasonHttp: (status: number) => string
      connectionCheckReasonForbidden: string
      connectionCheckReasonNotFound: string
      connectionCheckReasonServerError: string
      connectionCheckReasonInvalidResponse: string
      connectionCheckReasonUnknown: string
      connectionCheckReasonRateLimited: string
      connectionCheckReasonProtocolUnsupported: string
      connectionCheckReasonProtocolUnsupportedHint: string
      connectionCheckReasonModelRetired: string
      connectionCheckAgentNeedsAnthropicEndpoint: string
      connectionCheckAgentNeedsAnthropicEndpointHint: string
      connectionCheckReasonModelUnavailable: string
      connectionCheckReasonGeminiNativeMissing: string
      connectionCheckReasonAccountBalance: string
      connectionCheckReasonGatewayDisabled: string
      connectionCheckReasonModelRuntimeDisabled: string
      connectionCheckGatewayDisabledHint: string
      connectionCheckEnableModelGateway: string
      connectionCheckEnvironment: string
      connectionCheckProxy: string
      connectionCheckProxyDirect: string
      connectionCheckProxySystem: string
      connectionCheckProxyCustom: string
      connectionCheckTargetHost: string
      connectionCheckNetworkDiagnosis: string
      connectionCheckNetworkDiagnosisNone: string
      connectionCheckProxyNote: string
      connectionCheckNetworkFailureHint: (mode: string) => string
      connectionCheckCustomProxyFailureHint: (host: string) => string
      connectionCheckOpenProxySettings: string
      fetchModelsFailed: string
      retry: string
      modelSyncReasonNetwork: string
      modelSyncReasonInvalidBaseUrl: string
      modelSyncReasonProviderNotFound: string
      modelSyncReasonModelListUnsupported: string
      modelSyncReasonUnknown: string
      runtimeNotEnabledHint: string
      modelSyncNeedsApiKey: string
      modelSyncInProgress: string
    models: string
    modelId: string
    modelName: string
    addModel: string
    editModel: string
    /** 只测这一个模型（行内按钮）。 */
    testModel: string
    saveModel: string
    removeModel: string
    pinModel: string
    unpinModel: string
    /** 模型抽屉：手动把模型标记为免费（只影响筛选/展示，不改价格）。 */
    freeModel: string
    freeModelHint: string
    /** 价格为 0 时开关锁定，解释为什么不能关。 */
    freeModelAutoHint: string
    /** 模型行与选择器列表共用的「免费」徽章。 */
    modelFreeTag: string
    noModels: string
    ungroupedModels: string
    syncModels: string
    modelSyncTitle: string
    modelSyncAdded: string
    modelSyncMissing: string
    /** PLAT-63 C：第三组「本地多余（预设已变更）」。 */
    modelSyncLocalSurplus: string
    modelSyncLocalSurplusHint: string
    /** 模型计数旁的归档提示（不自动删除）。 */
    modelSyncStaleHint: (count: number) => string
    modelSyncApply: string
    modelSyncApplied: string
    modelSyncAppliedSummary: (added: number, updated: number, removed: number) => string
    modelRemovedNotice: (count: number) => string
    modelsClearedToast: (count: number) => string
    modelSyncFailed: string
    modelSyncUpToDate: string
    modelSyncUpToDateHint: string
    modelSyncRemovedHint: string
    modelSyncAddSummary: string
    modelSyncRemoveSummary: string
    modelTypeCapabilities: string
    /** T4/T5：模型级聊天协议选择。 */
    modelChatProtocol: string
    chatProtocolDefault: string
    chatProtocolChatCompletions: string
    chatProtocolResponses: string
    chatProtocolGemini: string
    /** PLAT-69：Anthropic Messages（`/v1/messages`）。 */
    chatProtocolMessages: string
    chatProtocolEndpointMissing: string
    chatProtocolToolHint: string
    agentProtocolSupport: string
    chat: string
    vision: string
    embedding: string
    tools: string
    reasoning: string
    imageGeneration: string
    videoGeneration: string
    rerank: string
    speech: string
    transcription: string
    ocr: string
    claudeCodeAgent: string
    openaiAgents: string
    newProviderName: string
  }
  preferences: {
    language: string
    displayStyle: string
    timeZone: string
    timeZoneFollowSystem: string
    timeZoneSearch: string
    timeZoneUnavailable: string
    timeZoneOpenTimesHint: string
    /** 「时区」那颗 ⓘ 的读屏名：念「它解释的东西 + 说明」，不念「更多信息」。 */
    timeZoneOpenTimesHintInfo: string
    proxyMode: string
    proxyAddress: string
    proxyBypassRules: string
    proxyRequestHint: string
    proxyRequestHintInfo: string
    proxySelfTest: string
    proxySelfTestRunning: string
    proxySelfTestPassedViaProxy: (status: number, seconds: string) => string
    proxySelfTestReachable: (status: number, seconds: string) => string
    proxySelfTestNotApplied: (resolvedProxy: string) => string
    proxySelfTestProxyNotRunning: (endpoint: string) => string
    proxySelfTestLocalNetwork: string
    proxySelfTestLocalNetworkHint: string
    proxySelfTestProxyAfterProbe: (endpoint: string) => string
    proxySelfTestProxyAfterProbeHint: string
    proxySelfTestCauseUnknownHint: string
    proxySelfTestProxyAnsweredBadly: (sentence: string) => string
    proxySelfTestUnattributable: (endpoint: string) => string
    proxySelfTestTargetReturnedBad: (status: number) => string
    proxySelfTestTargetRejected: (status: number, host: string) => string
    proxySelfTestAuthenticationHint: string
    proxySelfTestTargetDenied: (status: number, host: string) => string
    proxySelfTestDeniedHint: string
    proxyRejectedEmpty: string
    proxyRejectedUnsupportedProtocol: string
    proxyRejectedUnparsable: string
    proxyRejectedBypassRule: (rules: string) => string
    proxySocks5Implicit: string
    proxyAddressPlaceholder: string
    proxyBypassPlaceholder: string
    proxySystem: string
    proxyCustom: string
    proxyNone: string
    chinese: string
    english: string
    system: string
    light: string
    dark: string
    /**
     * 设置页「版本」那一段。**键只放这里**，不开第二套命名（同一页面两套词，以后谁找文案都得猜）。
     * 版本号、时刻都不进键：数字由数据填，时刻由 `formatShellInstant` 按读者时区格式化后传入。
     */
    version: {
      current: string
      latest: string
      unknown: string
      check: string
      justChecked: string
      autoCheck: string
      autoHint: string
      autoOffLine: string
      unavailableLine: string
      lastCheckedAt: (time: string) => string
      pill: {
        upToDate: string
        available: string
        unavailable: string
        checking: string
        notChecked: string
        autoOff: string
      }
    }
  }
  /**
   * 关于我们页。链接的动作字与失败句都在这里：**五颗按钮共用一个失败句**，
   * 不带目的地（点了「官网」失败却提示去 Releases，是错的）。
   */
  about: {
    title: string
    tagline: string
    settingsWithUpdate: string
    /**
     * 更新块里那颗唯一动作按钮——它不属于链接块，键就挂在 action 下。
     *
     * 文案是**用户拍过的字面**（2026-11-03）：页内「立即更新」是唯一执行按钮；
     * 顶栏那颗只负责发现，文字是陈述句「有新版本 {版本}」，点它进关于页。
     * 改这几个字要走用户确认，不许直接改：改文案的人通常连用例里的期望值一起改，
     * 测试仍然是绿的。
     */
    action: {
      update: string
      /** 顶栏按钮的读屏名（无版本号时）：说出动作——打开关于我们。 */
      updateAvailable: string
      /** 顶栏按钮的可见文字：**带目标版本号**，陈述句，不是命令句。 */
      updateToVersion: (version: string) => string
      /** 取不到版本号（或串太长塞不下）时的可见文字，不硬拼一个空版本号。 */
      updateNoVersion: string
      /** 上面那条的读屏名：**以可见文字开头**（label-in-name），后面再补动作。 */
      updateToVersionLabel: (version: string) => string
    }
    links: {
      changelog: string
      docs: string
      site: string
      feedback: string
      actionView: string
      actionFeedback: string
      openFailed: string
    }
    notes: {
      title: string
      /** 内容被截到上限时那一行：他看的是开头，也知道去哪儿看全。 */
      truncated: string
    }
  }
  notifications: {
    deliveryReason: {
      desktopDisabled: string
      pushUnavailable: string
      systemUnsupported: string
      handedToSystem: string
      sendFailedUnknown: string
    }
    channelsDescription: string
    scopeNote: string
    desktopEnabled: string
    desktopDescription: string
    toastEnabled: string
    toastDescription: string
    popupEnabled: string
    popupDescription: string
    bell: string
    bellUnread: (count: string) => string
    centerTitle: string
    /** 页脚 ⓘ 的三段：中心说明 / 页脚一行 / 为什么没有开关。 */
    footerInfoCenter: string
    footerInfoLine: string
    footerInfoHint: string
    centerUnreadGroup: string
    centerEarlierGroup: string
    centerMarkAllRead: string
    /** 通知中心底部「去设置」：只在产品声明了设置抽屉时渲染。 */
    centerOpenSettings: string
    centerMarkRead: string
    centerReadDone: string
    centerDeleteRead: string
    centerDeleteReadConfirm: string
    centerDeleteReadDone: (count: string) => string
    centerDeleteReadEmpty: string
    centerCancel: string
    sendTest: string
    desktopSystemGateHint: string
    desktopPermissionGranted: string
    desktopPermissionDenied: string
    desktopPermissionUnknown: string
    desktopPreferenceKept: string
    /** 通知设置页「发送到通道」行的四种不可投递原因：按码查表，屏幕不出现码（判序：适配器→凭据→启用态→目标）。 */
    channelBlockedAdapterNotSupported: string
    channelBlockedCredentialMissing: string
    channelBlockedNotEnabled: string
    sendTestHint: string
    sendTestSent: string
    sendTestToastOff: string
    sendTestFailed: string
    sendTestDesktopQueued: string
    sendTestDesktopFailed: (reason: string) => string
    toastClose: string
    centerRecordedGroup: string
    centerExpand: string
    centerCollapse: string
    centerEmptyHint: string
    centerStaleNotice: string
    centerReload: string
    /** 点「看原文」这类外链按钮却没打开时的那一句（列表上方的状态行）。 */
    centerLinkFailed: string
    centerUnknownHint: string
    channelsHeading: string
    /**
     * 通知详情里那一行「海报」（#46）。四态词**不带参数**（`StatusPill` 只收 `labelKey`），
     * 数字与原因在值那一行拼接；`hint.*` 是 ⓘ 里的两句（逐通道一行 / 不支持图片的那句）。
     */
    detail: {
      /** 详情是抽屉里的第二层视图：返回键的读屏名。 */
      back: string
      /** 通知中心每行那颗文字动作的可见字。 */
      entry: string
      /** 详情「送达」组的组名，以及组里「文字」那一行的行名；海报那行用下面的 `poster.label`。 */
      group: string
      text: string
      /**
       * 「文字」「海报」两行**共用**的三个状态词。`noImage`（这一版没有图）只属海报那一行，
       * 留在 `poster.state`——挂在海报名下的共用词会让改海报措辞时悄悄改掉文字行。
       */
      state: { sent: string; unconfirmed: string; failed: string }
      poster: {
        label: string
        /** 只剩 `noImage`：三个共用状态词已在 `detail.state`（见上）。 */
        state: { noImage: string }
        counts: { all: (count: number) => string; partial: (failed: number, total: number) => string }
        /**
         * 数字与原因之间那个「·」：两者字号不同（数字弱化、原因是正文色），只能是两个节点，
         * 连接符就得是文案而不是 CSS——**可见标点也算文案**，零字面量。
         *
         * 值里**不带空格**：节点之间由布局的 `gap` 给间隙，字符串再带就多出两边的空格。
         * 渲染条件是「有原因」——单通道没有数字时也要读作「未发送 · 通道未收下」。
         */
        value: { separator: string }
        reason: {
          timeout: string
          renderFailed: string
          tooLarge: string
          channelRefused: string
          channelUnavailable: string
          imageUnavailable: string
          multiple: string
        }
        hint: { unsupportedChannels: (count: number) => string; channelLine: (channel: string, reason: string) => string }
      }
    }
  }
  webSearch: {
    title: string
    subtitle: string
    general: string
    searchProviders: string
    fetchProviders: string
    defaultBadge: string
    defaultCapabilities: string
    defaultCapabilitiesHint: string
    defaultCapabilitiesMovedHint: string
    deferredBadge: string
    moreProviders: (count: number) => string
    railNoteTitle: string
    railGroupsHint: string
    railNote: string
    enabled: string
    disabled: string
    providerSettings: string
    generalSettings: string
    searchWithDate: string
    searchWithDateHint: string
    maxResults: string
    maxResultsHint: string
    defaultSearchProvider: string
    defaultSearchProviderHint: string
    defaultFetchProvider: string
    defaultFetchProviderHint: string
    summaryDefaultSearch: string
    summaryFetch: string
    summaryMaxResults: string
    summaryResultUnit: string
    summaryCutoff: string
    summaryBlacklist: string
    summaryBlacklistUnit: string
    summaryWithDate: string
    summaryOn: string
    summaryOff: string
    /* PLAT-60 · 策略 / 供应商 两个维度 */
    policyTab: string
    providersTab: string
    savePolicy: string
    defaultProvidersSection: string
    defaultProvidersHint: string
    defaultSearchRow: string
    defaultFetchRow: string
    resultsSection: string
    providerOptionReason: (name: string, reason: string) => string
    optionMissingKey: string
    /** 筛选胶囊的标签与计数分开：计数由组件渲染，文案里不再嵌数字。 */
    providerFilterAll: string
    providerFilterSearch: string
    providerFilterFetch: string
    providerFilterDisabled: string
    providerTableName: string
    providerTableCapabilities: string
    providerTableStatus: string
    providerTableDefault: string
    providerTableCredentials: string
    defaultSearchBadge: string
    defaultFetchBadge: string
    defaultReadonlyHint: string
    credentialKeySaved: (count?: number) => string
    credentialKeyMissing: string
    credentialBasicSaved: string
    credentialBasicMissing: string
    credentialNone: string
    configureProvider: string
    deferredProviderHint: string
    drawerTitle: (name: string) => string
    drawerDefaultHint: string
    /** 只读说明那颗 ⓘ 的读屏名。 */
    drawerDefaultHintInfo: string
    toggleImmediateHint: string
    builtinApiHost: string
    capabilityJoin: string
    searchUnavailableDisabled: string
    searchUnavailableMissingKey: string
    searchChainTitle: string
    searchChainEmpty: string
    searchStatusAvailable: string
    searchStatusFreeQuotaExhausted: string
    searchStatusTemporarilyUnavailable: string
    searchStatusCredentialUnavailable: string
    searchStatusPaidBalanceInsufficient: string
    searchStatusInactive: string
    searchStatusUnconfigured: string
    searchStatusDisabled: string
    searchResetAt: (time: string) => string
    searchInactiveHint: string
    credentialManagedByModel: string
    fetchUnavailableDisabled: string
    fetchUnavailableMissingKey: string
    compression: string
    compressionMethod: string
    compressionMethodHint: string
    compressionNone: string
    compressionCutoff: string
    compressionRagDeferred: string
    cutoffLimit: string
    cutoffLimitHint: string
    cutoffUnit: string
    cutoffChars: string
    cutoffTokens: string
    compressionEffect: (limit: number, unit: string) => string
    blacklist: string
    blacklistDomains: string
    blacklistPlaceholder: string
    blacklistHint: string
    removeTag: (tag: string) => string
    subscriptionsDeferred: string
    apiKey: string
    getApiKey: string
    docs: string
    fetchApiHostNote: string
    apiKeyRequiredHint: string
    invalidApiKeyError: (status: number) => string
    missingApiKey: string
    apiKeyPlaceholder: string
    savedApiKeyPlaceholder: string
    savedApiKeyMaskHint: string
    savedKeyLength: (count: number) => string
    invalidApiKeyWithLength: (status: number, count: number) => string
    invalidApiKeyCheckHint: string
    providerResponseInvalid: string
    noApiKeyHint: string
    showApiKey: string
    hideApiKey: string
    replaceApiKey: string
    editApiKey: string
    clickToReplace: string
    revealApiKeyFailed: string
    revealApiKeyUnavailable: string
    copyApiKey: string
    apiKeyCopied: string
    revealApiKeyBridgeFailed: string
    revealApiKeyMissing: string
    retry: string
    apiKeyRevealedHint: string
    removeApiKey: string
    removeApiKeyConfirm: string
    removeApiKeyConfirmAction: string
    cancel: string
    apiHost: string
    engines: string
    enginesPlaceholder: string
    basicAuthUsername: string
    basicAuthPassword: string
    enableProvider: string
    checkProvider: string
    checkingProvider: string
    checkSucceeded: string
    checkFailed: string
    saveProvider: string
    saveKeyAndAdvanced: string
    savedImmediately: (enabled: boolean) => string
    unsavedChanges: string
    saveFailed: string
    toggleSaveFailed: string
    defaultSaveFailed: string
    saveSettings: string
    saved: string
    unsaved: string
    loadFailed: string
    noProviders: string
    providerDisabledHint: string
    currentInternetOnly: string
    capabilitySearchKeywords: string
    capabilityFetchUrls: string
    capabilitySearchShort: string
    capabilityFetchShort: string
    endpoint: string
    phaseAvailable: string
    phaseAvailableHint: string
    phaseDeferred: string
  }
  storageCache: {
    title: string
    subtitle: string
    loading: string
    refresh: string
    dryRun: string
    dryRunHint: string
    metaSummary: (caches: number, size: string, clearable: number, sensitive: number) => string
    columnName: string
    columnSize: string
    columnRecords: string
    columnStatus: string
    columnUpdated: string
    columnActions: string
    clear: string
    compact: string
    recheck: string
    recheckFailed: string
    flagSensitive: string
    filterEmpty: string
    emptyValue: string
    ownerPlatform: string
    ownerProduct: (productId: string) => string
    tabAll: string
    tabPlatform: string
    tabAiRuntime: string
    tabProducts: string
    tabDerivedData: string
    categoryPlatform: string
    categoryAiRuntime: string
    categoryProduct: string
    categoryDerivedData: string
    statusReady: string
    statusEmpty: string
    statusInspectionFailed: string
    statusSucceeded: string
    statusFailed: string
    statusSkipped: string
    neverInspected: string
    fieldKind: string
    fieldDurability: string
    fieldSensitivity: string
    fieldLastUpdated: string
    fieldRecordCount: string
    fieldSize: string
    fieldWarnings: string
    fieldBackupPolicy: string
    operationFailed: string
    /**
     * 失败原因：九条与 `CACHE_ERROR_CODES` 一一对应，按原因码取句子，不在代码里拼原因。
     * 运行时原文（`ENOENT: ...`）只进审计与日志，不上屏。
     */
    errorReasonNotFound: string
    errorReasonNotClearable: string
    errorReasonNotCompactable: string
    errorReasonInProgress: string
    errorReasonDenied: string
    errorReasonProviderFailed: string
    errorReasonInspectionFailed: string
    errorReasonRequiresProduct: string
    errorReasonRuntimeActive: string
    /** 「拿不到」不是「没有」：没有原因码时明说没拿到，不编一个原因。 */
    errorReasonUnavailable: string
    /** 刷新失败但旧数据仍在：必须说清是旧数据，否则用户以为缓存没了。 */
    staleDataNotice: string
    confirmClear: (name: string) => string
    confirmCompact: (name: string) => string
    confirmSensitiveClear: string
    confirmSensitiveCompact: string
    confirmDerivedWarning: string
    confirmDryRunHint: string
    historyTitle: string
    historyEmpty: string
    historyColumnCache: string
    /** 历史里的缓存已不在当前注册表：给中性说法，绝不印内部点分 id。 */
    historyUnknownCache: string
    historyColumnOperation: string
    historyColumnResult: string
    historyColumnTime: string
    /** 隔离副本（`.corrupt-*`）清单：标题、说明、四列表头、两种情况下的附加说明。 */
    quarantineTitle: string
    quarantineWhat: string
    quarantineWhatAria: string
    quarantineEmpty: string
    quarantineColumnFile: string
    quarantineColumnLocation: string
    quarantineColumnSize: string
    quarantineColumnModified: string
    quarantinePartial: (directories: number) => string
    quarantineTruncated: (listed: number) => string
    historyDryRun: string
    operationClear: string
    operationCompact: string
    operationInvalidate: string
    backupExclude: string
    backupInclude: string
    backupMetadataOnly: string
    toastCleared: (name: string, dryRun: boolean) => string
    toastCompacted: (name: string, dryRun: boolean) => string
    toastSkipped: (name: string) => string
    kindMemory: string
    kindRuntimeHandle: string
    kindJsonFile: string
    kindSqliteDerived: string
    kindLocalStorage: string
    kindParquetPartition: string
    durabilitySessionOnly: string
    durabilityPersistedDerived: string
    durabilityRebuildable: string
    durabilityUserDataLike: string
    sensitivityNone: string
    sensitivityContainsUserContent: string
    sensitivityContainsSecretRef: string
  }
}

export const platformText: Record<AppLanguage, PlatformText> = {
  'zh-CN': {
    brand: {
      title: 'AI Desktop',
      subtitle: '基础工作台'
    },
    nav: {
      chief: CHIEF_NAME,
      settings: '设置',
      home: '生肖殿'
    },
    agentHall: agentHallText['zh-CN'],
    home: {
      actions: {
        analyze: '立即分析',
        generate: '生成帖子'
      },
      pills: {
        live: 'ACTIVE · 一直在动'
      },
      legend: {
        skill: 'skill',
        file: 'file',
        eval: 'eval',
        packet: 'packet'
      },
      panels: {
        roles: '角色与岗位',
        usage: '今日用量',
        rolesCount: '· {count}',
        taskCount: '{count} 条',
        dayDshLabel: '· DSH 全天（全部会话 + 记忆整理）',
        dayDshTokens: '{value} tok',
        dayDshUnavailable: '读不到',
        loadEarlier: '加载更早的记录',
        rolesEmpty: '还没有角色',
        tasksEmpty: '还没有工作记录',
        tasksFixedRoleOnly: '这里只列各模块的工作；小道童与祖师爷的动作不在任务里显示。',
        openTask: '打开详情：{name} · {job} · {badge}',
        openCapability: '打开：{name}',
        filterRole: '按角色筛选：{name}'
      },
      fixed: {
        coordinator: 'Chief Bot · 调配中枢',
        external: '对外频道对接'
      },
      duty: {
        label: '值班',
        today: '今日 {count} 条',
        last: '最近 {time}',
        failed: '失败 {failed} 条',
        unreadable: '值班数据读不到'
      },
      usage: {
        title: '今日用量 —',
        metaIdle: '现在没有角色在干活 · {day}',
        metaBusy: '现在 {count} 个角色在干活 · {day}'
      },
      status: {
        active: '进行中',
        busy: '忙碌',
        done: '已完成',
        offline: '未启用',
        idle: '待命'
      },
      terminal: {
        handoff: 'HAND OFF',
        recv: 'RECV',
        sent: 'SENT',
        kept: 'KEPT',
        channel: 'CHANNEL',
        title: 'zsh · ~/zodiac-bus · 最近 24 小时',
        empty: '最近 24 小时还没有动作'
      },
      placeholder: '—'
    },
    agentDock: {
      status: {
        starting: '小道童正在启动',
        open: '小道童已打开',
        failed: '小道童启动失败，点按重试'
      }
    },
    status: {
      productLoaded: '个产品已加载',
      productsLoaded: '个产品已加载',
      loading: '加载中',
      saved: '已保存',
      failed: '保存失败'
    },
    windowChrome: {
      controls: '窗口控制',
      minimize: '最小化',
      maximize: '最大化',
      restore: '向下还原',
      close: '关闭',
      menu: '应用菜单'
    },
    workspace: {
      eyebrow: 'Electron 壳已运行',
      title: 'Hello World',
      copy: '桌面基础壳已经具备主进程、preload 桥、IPC、菜单、托盘和 React 工作区。',
      loadedProducts: '已加载产品',
      manifestDriven: 'Manifest 驱动',
      runtime: '运行时',
      preloadApi: 'Preload API',
      app: '应用',
      theme: '主题',
      node: 'Node',
      chrome: 'Chrome',
      tools: '工具',
      skills: '技能',
      agents: '智能体',
      panelActions: '面板操作', panelTabs: '面板标签', panelClose: '关闭面板', panelReopen: '重新打开面板', panelEmbedded: '嵌入页面',
      panelDockRight: '停靠右侧', panelDockBottom: '停靠底部', panelDetach: '分离窗口', panelResetSize: '恢复默认尺寸',
      panelUnsupported: '当前空间不足', panelFallback: '面板', pageFallback: '页面', panelResize: '调整面板大小', panelInspector: '检查器', inspectorTitle: '检查器',
      inspectorDraft: '检查器草稿', inspectorSelection: '检查器选择', inspectorSelect: '选择检查项', inspectorSelected: '已选择',
      panelModeUnsupported: '此面板不支持该位置', panelCapabilityMissing: '当前版本不支持此能力', panelReturnToPage: '返回页面',
      panelShowPanel: '显示面板', panelCommandRejected: '操作被拒绝，面板状态未改变', panelCommandFailed: '操作失败，请重试',
      panelHandoffUnsaved: '面板还有未保存内容，已取消关闭', panelHandoffSensitive: '面板包含敏感草稿，已取消关闭',
      panelHandoffUnsupported: '当前版本不支持内容交接，已取消关闭',
      windowHostUnavailableTitle: '工作区窗口不可用', windowHostUnavailableContext: '未取得宿主上下文，已停止加载窗口内容',
      windowHostUnavailablePanel: '当前窗口没有可承载的面板', windowHostUnavailableUnreadable: '读取本窗口的面板状态失败，面板可能仍在', windowHostUnavailableHint: '请回到主窗口重试，或重启应用',
      windowPreparingDetail: '正在把面板移入本窗口，请稍候', windowPanelPlaceholder: '此面板内容尚未接线',
      tabStrip: '工作区标签', tabClose: '关闭标签', tabOpenPage: '打开页面', tabActions: '标签操作', tabCloseOthers: '关闭其他标签',
      tabCloseRight: '关闭右侧标签', tabReopen: '重开最近关闭的标签', tabReopenUnavailable: '没有最近关闭的标签',
      tabCloseUnavailable: '当前没有活动标签', tabCloseOthersUnavailable: '没有其他标签可关闭', tabCloseRightUnavailable: '右侧没有标签可关闭',
      tabPageMissing: '页面不可用', tabEmptyTitle: '当前没有打开的页面', tabEmptyHint: '从顶部标签栏打开一个页面开始工作',
      tabCommandRejected: '操作被拒绝，工作区布局未改变', tabCommandFailed: '操作失败，请重试',
      tabCommandTimeout: '没有收到回应，先看一眼窗口停靠回去没有，再决定要不要重试',
      tabDetach: '分离到新窗口', tabDetachUnavailable: '当前没有可分离的标签',
      tabDetachUnsupported: '该页面不支持分离到新窗口', tabDetachAlreadyDetached: '该标签已在独立窗口中',
      tabDetachLimitReached: '独立窗口数量已达上限，请先把其中一个窗口回停靠',
      tabRejectStaleRevision: '界面里的布局刚被别处改过，这次操作没生效，已按最新布局重试',
      tabRejectNotOwner: '这个标签属于另一个窗口，请在那边操作',
      tabRejectInvalidRequest: '这次操作的参数不完整，再点一次也没用；请关掉窗口重开后再试',
      tabRejectRegistrationMissing: '这个页面没在当前窗口注册，打不开',
      tabRejectTransferInProgress: '这个标签正在另一个窗口之间转移，等它落定后再点一次',
      tabRejectMainWindowClosing: '主窗口正在关闭，这次操作没有执行；重新打开后再试',
      tabRejectUnsupported: '当前版本不支持这个操作，重试也不会变成可用',
      pageWindowRedock: '回停靠到主窗口',
      panelWindowRedock: '回停靠到主窗口',
      panelWindowRedockFailed: '回停靠失败，请重试或点击窗口关闭按钮',
      draftGateTitle: '有未保存的草稿', draftGateSensitive: '此设置表单里有敏感草稿（API Key）。请先保存、明确丢弃或取消离开。',
      draftGateUnsaved: '此页面有未保存的草稿。请先保存、明确丢弃或取消离开。',
      draftGateSave: '保存并离开', draftGateDiscard: '丢弃并离开', draftGateCancel: '取消',
      draftGateSaveFailed: '保存失败：窗口保持打开，草稿已保留', draftGateHint: '草稿不会被写入工作区布局。'
    },
    settings: {
      modelService: '模型服务',
      assistantLibrary: '助手库',
      aiRoles: 'AI 角色',
      webSearch: '网页搜索',
      storageAndCache: '存储与缓存',
      taskAutomation: '定时作业',
      localMcp: '本机 MCP',
      basicSettings: '基础设置',
      settingsFileUnreadable: '设置文件读不到，已按默认设置启动。',
      settingsFileRetry: '重试读取',
      settingsFileCopyKept: (path) => `坏文件已保留副本：${path}`,
      settingsFileCopyMissing: '坏文件未能保留副本。',
      settingsReset: '重置设置',
      settingsResetConfirmTitle: '重置设置？',
      settingsResetConfirmBody: '这会把设置文件重建为默认值，当前设置无法恢复。坏文件与副本不会被删除。',
      settingsResetConfirm: '确认重置',
      settingsResetCancel: '取消',
      notifications: '通知', channels: '频道', channelCreate: '创建频道', channelRefresh: '刷新', channelPlanned: '等待适配器发布', channelRunning: '运行中', channelDisable: '停用', channelRestart: '重启', channelCredentialConfigured: '已保存', channelCredentialMissing: '还没填', channelCredentialUnavailable: '读不到', channelSaveCredential: '保存凭据', channelNoInstances: '尚无频道实例', channelStaleNotice: '没能更新，下面是上次读到的频道', channelDetailsStaleNotice: '这次没能刷新详情，下面是上次读到的内容', channelName: '名称', channelAgentId: 'Agent ID', channelCredential: 'Bot Token', channelCredentialField: { bot_token: 'Bot Token', app_token: 'App Token', app_id: 'App ID', client_secret: 'Client Secret', app_secret: 'App Secret' }, channelCredentialFieldRequired: '{field} 还没填，这一项是必填', channelTokenInfoAria: 'Bot Token 怎么填', channelAllowedChatsInfoAria: '允许的会话怎么填', channelAppCredential: 'App Token', channelLarkAppId: '飞书 App ID', channelLarkAppSecret: '飞书 App Secret', channelQqAppId: 'QQ App ID', channelQqClientSecret: 'QQ Client Secret', channelDiscordBotToken: 'Discord Bot Token', channelWechatEnrollment: '微信二维码授权（等待协议冻结）', channelDelete: '删除', channelUpdate: '保存更改', channelEnable: '请求启用', channelEnableBlocked: '等待适配器支持证据', channelAdapterUnavailable: '适配器尚未实现，暂不接收凭据', channelDeleteConfirm: '删除频道会断开连接并清理本地密钥引用，确认继续？', channelCancel: '取消', channelRuntimeLifecycle: '运行状态', channelRuntimeMissing: '未运行', channelNotRunning: '未运行', channelOperationFailed: '操作失败，请重试', channelCatalogStatus: { planned: '计划中', blocked: '暂不可用', supported: '可用' }, channelCatalogReason: { supported: '可以添加', planned: '还没上线', blockedImplemented: '这个版本还不能启用', blockedUnimplemented: '这个版本还不支持' }, channelConversationKind: { direct: '私聊', group: '群组', channel: '广播频道' }, channelState: { 'credential-missing': '还没填密钥', 'configuration-ready': '未启用', disabled: '已停用', deleting: '正在删除', 'runtime-ready': '已启用' },
      channelAdd: '添加',
      channelPlatformPurpose: {
        telegram: '通过 Telegram 机器人用长轮询接收和回复消息。',
        feishu: '通过飞书机器人接收和回复消息。',
        qq: '通过 QQ 机器人接收和回复消息。',
        wechat: '这一版还接不了：微信没有可对接的对外协议。',
        discord: '通过 Discord 机器人接收和回复消息。',
        slack: '通过 Slack 机器人接收和回复消息。'
      },
      channelUnsupportedPane: '这一版还接不了，先把 Telegram 接上。',
      channelNeedsEvidence: '这个平台还没有通过真机验收；不影响你启用，应用会现场检查一次连接。',
      channelEnableSelfCheckHint: '点启用会用已存凭据现场检查一次连接，通过就打开。',
      channelFailureReason: Object.freeze({
      'adapter-not-supported': '这个平台还没接上，这一版启用不了',
        'channel-adapter-unverified': '这个平台已经实现，但这一版还没有接现场自检，暂时不能从这里启用',
      'adapter-runtime-start-failed': '连接没能起来，可以再试一次；反复失败就看一眼日志',
      'channel-agent-missing': '这条频道绑的助手不在了，刷新之后重选一个',
      'channel-credential-invalid': '这个平台不接受这种凭据，检查一下再填',
      'channel-credential-missing': '还没有存 Token，先在「编辑」里填一把再启用',
      'channel-credential-mutation-incomplete': '上一次更换没走完，重新打开编辑保存一次就能接着来',
      'channel-credential-mutation-unattributed': '上一次更换没记到发起者，重新保存一次把它收拾干净',
      'channel-credential-recovery-exhausted': '这把凭据反复恢复失败，重新填一把新的',
      'channel-credential-unavailable': '存过，但读不出来了——重新保存一次会换一把新的',
      'channel-delete-pending': '这条频道正在删除，等它删完再改',
      'channel-management-metadata-failed': '这条频道的状态没存上，可以再试一次',
      'channel-management-recovery-pending': '上一次的更换还在收尾，等一会儿再试',
      'channel-not-found': '这条频道已经不在了，刷新一下列表',
      'channel-policy-invalid': '访问策略填得不对，检查一下再存',
      'channel-runtime-generation-stale': '频道状态刚变过，这次没有生效，再点一次就好',
      'channel-runtime-owner-conflict': '启用时这条频道正被另一处改动抢着，稍等一秒再试一次',
      'channel-runtime-owner-lost': '启用过程中运行许可被别的操作抢走了，再点一次就好',
      'channel-runtime-owner-missing': '这次启用已经没有对应的运行许可了，再点一次就好',
      'channel-smoke-failed': '这次没有通过检查',
      'conversation-session-missing': '这条对话还没绑定会话，先让它收到一条消息',
      'session-selection-unavailable': '会话列表现在打不开，稍后再试',
      'telegram-conflict': '另一个程序也在用这个机器人，先关掉那一处再试',
      'lark-connect-failed': '凭据是对的，但长连接没建立起来——检查代理与飞书网关是否可达',
        'lark-tenant-domain-unresolved': '没能确定这个应用属于飞书中国站还是国际站——检查 App ID 与 App Secret，或网络/代理是否通',
      'lark-network-unavailable': '网络或代理连不通，检查代理后重试',
      'lark-provider-rejected': '飞书拒绝了这个应用凭据：检查 App ID 与 App Secret',
      'lark-proxy-unresolved': '没能确定走哪条代理，所以没有建立连接——检查应用的网络设置',
      'lark-rate-limited': '请求太频繁被限流，等一会儿再试',
      'qq-network-unavailable': '网络或代理连不通，检查代理后重试',
      'qq-provider-rejected': 'QQ 拒绝了这个应用凭据：检查 AppID 与 Secret，并确认机器人已开通群/频道消息权限',
      'qq-rate-limited': '请求太频繁被限流，等一会儿再试',
      'discord-auth-rejected': 'Discord 不认这把 Bot Token（401，填错或被吊销），去开发者后台重新生成一枚再填',
      'discord-credential-missing': '还没存 Bot Token，先在「编辑」里填一把再启用',
      'discord-credential-rejected': 'Discord 不认这把 Bot Token（填错或被吊销），去开发者后台重新生成一枚再填',
      'discord-gateway-endpoint-blocked': 'Discord 挡住了「取网关地址」这个请求（403）：不是 Token 的问题（同一枚 Token 别处能用），换个网络或代理再试；反复出现就把这条发给我们',
      'discord-intents-disallowed': 'Discord 没允许读取消息内容：去开发者后台 → 你的应用 → Bot → 打开 Message Content Intent，保存后回来再点一次启用',
      'discord-network-unavailable': '网络或代理连不通，检查代理后重试',
      'discord-provider-rejected': 'Discord 拒绝了这次请求（Bot Token 无效或没有权限），检查 Token 后重试',
      'discord-rate-limited': '请求太频繁被限流，等一会儿再试',
      'slack-network-unavailable': '网络或代理连不通，检查代理后重试',
      'slack-provider-rejected': 'Slack 拒绝了这个 Token：检查 Bot Token 与 App Token，并确认 App 侧已打开 Socket Mode',
      'slack-rate-limited': '请求太频繁被限流，等一会儿再试',
      'telegram-credential-missing': '还没有填写 Token，先在「编辑」里填一把',
      'telegram-network-unavailable': '网络或代理连不通，检查代理后重试',
      'telegram-provider-rejected': 'Token 被 Telegram 拒绝了，换一把再试',
      'telegram-proxy-unavailable': '代理连不上：检查代理设置之后再试',
      'telegram-rate-limited': '请求太频繁被限流，等一会儿再试',
      'telegram-runtime-start-failed': '连接没能启动起来——具体原因写在这次运行的日志里',
      }),
      // 事实 + 下一步。原因不明这件事不解释（用户要的是下一步）。
      channelFailureReasonUnknown: '这次没通过，再试一次',
      channelOperationFailedUnknown: '这次没有成功，具体原因没说清楚，可以再试一次',
      channelLogs: '日志',
      channelEdit: '编辑',
      channelTokenMask: '********',
      channelTokenNone: '还没有 Token',
      channelTokenCurrentNone: '这个频道还没有存 Token',
      channelTokenEnterHint: '这个频道还没有 Token：填一个再保存，留空保存不会存上任何东西。',
      channelTokenVisibility: '显示或隐藏刚输入的 Token',
      channelTokenUnavailable: '存过，但读不出来了——重新保存一次会换一把新的',
      channelTokenUnavailableHint: '现在这把读不出来：填一把新的再保存，会换掉它。',
      channelTokenVisibleHint: '仅本机显示，关掉就恢复点号。',
      channelLogsEmpty: '这个频道还没有记录',
      channelEnableSwitch: '启用这个频道',
      channelAutoDisabledNotice: '这条通道曾被「只允许一条」规则自动停用',
      channelAutoDisabledEnable: '启用',
      channelAutoDisabledInfo: '同一时刻只允许一条通道接收推送。规则自动停用了它；恢复要你自己确认，因为另一条正在收的通道会让位。',
      channelAutoDisabledInfoAria: '这条提示的说明',
      channelAutoDisabledEnableFailed: '没有启用成功：{reason}',
      channelAutoDisabledReasonCode: '原因码',
      channelTestSend: '发送测试消息',
      channelOpenConversation: '查看这个频道的会话',
      channelOpenConversationFailed: '这条对话还没绑定会话，或会话列表暂时打不开。',
      channelConversationUnreadable: '会话列表读不到，点一下再试一次',
      channelConversationUnreadableAgain: '会话列表还是读不到，稍后再试',
      channelConversationRetry: '再试一次',
      channelTestMessageBody: '来自观潮的一条测试消息：收到它说明这个频道能把消息发到手机。',
      // `{target}` 是会话名（`Telegram · 贾维斯`）或平台名（读不到名字时）。
      // **只给事实**：发了没、发给谁。「已发给」而不是「已送达」——后者我们证明不了，
      // 但这件事靠用词表达，不靠一句免责长句。
      channelTestAccepted: '已发给 {target}',
      channelTestUnconfirmed: '已发给 {target}，未拿到回执',
      channelTestNotReady: '这条频道没在运行，先启用',
      // 界面上**没有「绑定」入口**：不许把人指到做不到的地方（我们的红线）。
      // 真实可做的下一步是「先在手机上发一条」——入站到达且还没有目标时会自动记下这个对话。
      channelTestNoTarget: '先在手机上给这个机器人发一条消息，它就会自动记下这个对话',
      // 同样不许指路到没有入口的地方：界面里现在没有「选一个对话」的操作，只能如实说清限制。
      channelTestAmbiguousTarget: '绑了不止一个对话，这条没有发',
      channelTestRejected: '通道拒收了，原因见日志',
      channelFieldAllowedChats: '允许哪些会话发消息',
      channelTokenReadOnly: '旧 Token 不会显示，也不会被复制；留空表示不修改。',
      channelTokenReplaceHint: '留空表示不修改；输入新 Token 会整串替换',
      channelTokenCurrent: '当前已存：{mask}',
      channelTokenRevision: '第 {count} 次保存',
      channelCredentialRequired: '这条频道还没有 Token，需要填一个',
      channelCredentialSaveFailed: 'Token 没存上，请重试',
      channelCredentialUnverified: '没确认到是否存上，重开弹层看一下',
      channelCreatedWithoutCredential: '频道建好了，但 Token 没存上——在「编辑」里重新填一次',
      channelAllowedChatsHint: '一行一个，也可以用逗号分隔；留空＝允许所有会话。',
      channelAllowedChatsRisk: '留空＝允许所有会话——任何人都能用这个机器人。',
      channelAllowedChatsAll: '现在是允许所有：任何人都能用这个机器人。',
      channelAllowedChatsPolicies: '这个频道已有显式放行名单：留空不会放开所有人。',
      channelAllowedChatsUnknown: '无法确认这个频道是否已有放行名单，留空的作用未知。',
      settingsNavGroupModels: '模型与助手',
      settingsNavGroupSystem: '系统与数据',
      settingsNavGroupNotify: '通知与频道',
      settingsNavGroupOther: '其他',
      channelLogsTitle: '{name} — 日志',
      channelLogsCopy: '复制', channelLogsCopied: '已复制',
      channelLogsRetry: '重试',
      channelLogsEmptyTitle: '这个频道还没有记录。',
      channelLogsEmptyHint: '开启、改动、发送失败都会记在这里。',
      channelLogsReadFailed: '日志没读出来。',
      channelLogsReadFailedHint: '已有的记录不会因此丢失，这次只是没读到。',
      channelLogsFooter: '记录连接的启动与停止、引起中断的错误，以及最近一次发送失败；不记录每一次轮询。',
      channelLogsFooterInfo: '记录范围说明',
      channelLogsTimeZone: '时间均为 {zone}',
      channelLogsUnknownCode: '没有更多说明',
      channelLogOperationPrefix: '操作：',
      channelLogEnableFailedPrefix: '启用没有通过——',
      channelLogRuntimePrefix: '运行异常：',
      channelLogLifecyclePrefix: '运行：',
      channelLogDeliveryPrefix: '发送失败：',
      channelLogUncertainPrefix: '不确定：',
      channelLogByRulePrefix: '按规则未发送：',
      channelLogActionText: Object.freeze({
        actionCreate: '创建了这个频道',
        actionUpdate: '修改了频道设置',
        actionProvision: '写入了凭据',
        actionRotate: '更换了凭据',
        actionDisable: '停用了推送',
        actionRequestEnable: '启用了推送',
        actionRestart: '重启了运行时',
        actionTargetSet: '调整了接收消息的会话',
        actionPolicyCreate: '添加了一条放行名单',
        actionPolicyDelete: '删除了一条放行名单',
        actionDelete: '删除了这个频道'
      }),
      channelLogRuntimeText: Object.freeze({
        runtimePolicyDenied: '这个会话不在放行名单里，消息没有处理',
        runtimeMentionRequired: '群里没有 @ 机器人，已按规则忽略',
        runtimeContentRejected: '这条消息的内容类型不支持，已跳过',
        runtimeReceiptWithoutWorkItem: '消息收到了，但对应的任务不见了',
        runtimeStaleGeneration: '旧的一次运行已经过期，被拒绝',
        runtimeAgentMissing: '绑定的助手不在了，收不到消息',
        runtimeWorkCapacityExhausted: '待处理的消息太多，暂停接收',
        runtimeLifecycleFenced: '运行的代际变了，这次处理被放弃',
        runtimeInboundFailed: '收到的消息没能处理成功',
        runtimeConversationSwitched: '这个对话已切换到新助手的会话'
      }),
      channelLogLifecycleText: Object.freeze({
        runtimeStarted: '连接已启动',
        // 这一行只由「读者停用 / 应用退出」写入（`stopOwned`）；意外中断走「正在自动重试」那一行，
        // 两者不能共用「连接已停止」——读者分不清是不是自己停的。
        runtimeStopped: '已停用推送（你停用的，或应用退出时自动停）'
      }),
      channelLogTelegramFailureText: Object.freeze({
        telegramConflict: '另一个程序也在用这个机器人，收消息被中断',
        telegramProviderRejected: '机器人凭据被平台拒绝，需要重新填 Token',
        telegramNetworkUnavailable: '网络连不上，收消息中断',
        telegramProxyUnavailable: '代理这一跳没连上，收消息中断',
        telegramRuntimeStartFailed: '连接启动失败，收消息没起来',
        channelRuntimeOwnerMissing: '这次启用已经没有对应的运行许可了，再点一次',
        channelRuntimeGenerationStale: '频道状态刚变过，这一次没有生效，再点一次',
        channelRuntimeOwnerLost: '启用过程中运行许可被别的操作抢走了，再点一次',
        telegramRuntimeEvidenceMissing: '缺少真机验证记录，所以没有启动',
        telegramPollRetrying: '暂时连不上，正在自动重试；不用做什么，恢复后会记一行「已恢复」',
        telegramPollRecovered: '已恢复自动收消息',
        telegramPollAbandoned: '连续重试都失败，已停止自动重连；检查网络或代理后重新启用这条通道',
        telegramRateLimited: '请求太频繁，被平台限流，稍后会自动重试',
        telegramPollFailed: '这一次取消息失败，稍后会自动重试',
        telegramUpdateInvalid: '收到一条看不懂的消息，已跳过'
      }),
      channelLogDeliveryText: Object.freeze({
        // 具体码优先：有它就不再显示下面那句兜底。
        'delivery-provider-rejected': '平台拒绝了这条消息（可能是找不到这个会话）',
        'delivery-target-invalid': '目标会话的 ID 不合法，一个请求都没发出去',
        'delivery-rate-limited': '被平台限流了，等一会儿会自动重试；不用做什么',
        'delivery-host-unavailable': '通道宿主没在运行，这条没有发出去；重启应用或重新启用这条通道',
        'channel-delivery-unavailable': '通道暂时不可用，这条没有发出去',
        'delivery-target-disabled': '接收的目标已停用，这条没有发出去；到频道设置里重新启用目标',
        'delivery-no-target-bound': '还没有接收消息的对话，这条没有发出去；在频道设置里绑定一个接收对话',
        'delivery-not-authorized': '没有权限发到这条对话，这条没有发出去',
        'delivery-permission-denied': '没有权限发到这条对话，这条没有发出去',
        // 兜底：只有拿不到具体码时才会出现，别把它当解释。
        'channel-delivery-failed': '这次没有发出去，具体原因没有记录',
        'delivery-send-lease-expired': '发送没有回音，按未确认处理',
        'delivery-lifecycle-fenced': '运行的代际变了（重启或换代际），这次发送被放弃；不用做什么',
        'channel-rejected': '通道拒收了这条',
        unknownAfterSend: '已交给通道，但没拿到回执'
      })
    },
    taskAutomation: {
      title: '定时作业', subtitle: '平台与产品注册的定时作业只读列表。', refresh: '刷新', retry: '重试', emptyValue: '—',
      deliveryHealth: '投递健康', healthUpdated: (time) => `最近更新 ${time}`,
      healthEmpty: '任务开始运行后，这里会显示成功、失败与跳过计数。',
      scheduledTaskDelivery: '我的定时任务投递',
      resourceJobRuns: '资源任务最近一次运行',
      resourceJobRunsEmpty: '当前没有已注册的资源任务。',
      healthScopeNote: '投递=定时任务把消息投递到频道/通知；运行=产品资源任务最近一次执行。两者口径不同，分别统计。',
      myTasks: '我的定时任务',
      columns: { name: '名称', status: '状态', schedule: '调度', nextRun: '下次运行', lastResult: '最近结果', actions: '操作', source: '来源', registration: '注册状态', lastRun: '最近运行' },
      all: '全部', searchTasks: '搜索任务名称', tasksLoading: '正在加载定时任务…', tasksLoadFailed: '定时任务加载失败。', loadMore: '加载更多',
      filterEmpty: '当前筛选下没有任务。', clearFilters: '清除筛选',
      emptyTasksBody: '在对话里对助手说「每天早上 9 点总结行情」，就会在这里出现一条定时任务；你也可以随时暂停或查看它的投递健康。',
      status: { active: '运行中', paused: '已暂停', completed: '已完成' },
      outcome: { success: '成功', failed: '失败', skipped: '已跳过', never: '从未运行' },
      runUnreadable: '暂时读不到',
      details: '详情', collapse: '收起', taskDeliveryHealth: '本任务投递健康', recentChanges: '最近变更', noChanges: '暂无变更记录。',
      delivered: '已投递', failed: '失败', pending: '待投递', skipped: '已跳过', unknown: '未知',
      deliverySkipReason: {
        'delivery-no-target-bound': '这条任务还没绑定频道，去「频道」里绑定一个就会开始投递',
        'delivery-target-disabled': '绑定的频道已停用，重新启用后才会投递',
        'delivery-empty-output': '这次运行没有可投递的内容',
        'delivery-not-authorized': '投递身份校验未通过，已按安全策略跳过',
        'delivery-retry-not-permitted': '这次投递不满足重试条件，不再重试',
        'delivery-owner-invalid': '投递由另一次运行持有，本次跳过'
      },
      deliverySkipReasonUnrecorded: (count) => `${count} 次跳过没有记录原因（属于缺陷，已按异常记录）`,
      // 说的是「这次改动有没有生效」，不是「谁接受了谁」：与左侧动作词连起来读成一句事实
      // （「创建 · 已生效」「暂停 · 未生效」）。两种取值都只是平台没让改动落地，不是失败，档位 muted。
      auditAccepted: '已生效', auditRejected: '未生效',
      auditAction: { create: '创建', update: '更新', pause: '暂停', resume: '恢复', delete: '删除', 'run-now': '立即运行', 'cancel-run': '取消运行', 'runtime-transition': '运行时状态变更', 'channel-delete-cleanup': '清理投递频道' },
      resourceJobs: '平台与产品资源任务', resourceLoading: '正在加载资源任务…', resourceLoadFailed: '资源任务加载失败。',
      resourceBridgeMissing: '缺少接口，应用可能未重启；请重启应用后重试。', resourceLoadTimeout: '读取资源任务超时，请重试。',
      resourceEmptyBody: '启用某个产品的自动采集能力后，这里会显示它的调度、注册状态、下次运行与最近一次结果。未注册 ≠ 出错，通常代表该能力未启用。',
      resourceNote: '「未注册」表示该产品当前没有把它的调度注册进平台；通常意味着该能力未启用。本页只读，启用/停用在对应产品里操作。',
      allSources: '全部来源', allStatuses: '全部状态', platform: '平台', product: '产品', registered: '已注册', notRegistered: '未注册',
      resourceCount: (total, filtered) => `共 ${total} 项 · 筛选后 ${filtered} 项`,
      resourceCountWithPage: (total, filtered, page, pages) => `共 ${total} 项 · 筛选后 ${filtered} 项 · 第 ${page}/${pages} 页`,
      resourcePageSize: '每页', resourcePrevPage: '上一页', resourceNextPage: '下一页',
      resourcePageIndicator: (page, pages) => `第 ${page} / ${pages} 页`,
      schedule: {
        everySeconds: (count) => `每 ${count} 秒`,
        everyMinutes: (count) => `每 ${count} 分钟`,
        everyHours: (count) => `每 ${count} 小时`,
        cron: (expression) => `Cron ${expression}`,
        onceAt: (time) => `一次 · ${time}`,
        manual: '手动',
        startup: '启动时',
        event: (topic) => `事件 · ${topic}`
      },
      policy: '执行策略', balanced: '平衡', conservative: '保守',
      policyCurrent: '当前策略', policyExplanation: '影响自动化的带宽门槛：并发上限、最短调度间隔、单次运行超时。',
      policyConcurrencyLimit: '并发上限', policyConcurrencyValue: (count) => `${count} 个任务并行`,
      policyMinInterval: '最短调度间隔', policyTimeout: '单次运行超时', policyTimeoutValue: (minutes) => `${minutes} 分钟`,
      policyLoading: '正在加载策略…', policyLoadFailed: '策略加载失败',
      policyEmptyNote: '当前没有自动任务，策略会在任务开始运行后生效。'
    },
    assistants: {
      title: '助手',
      assistants: '助手',
      topics: '话题',
      addAssistant: '添加助手',
      newTopic: '新话题',
      noAssistant: '未选择助手',
      noTopics: '暂无话题',
      topicRequiredHint: '先在上面选一个话题',
      defaultAssistant: '平台默认助手',
      selectTopic: '选择一个话题开始聊天',
      emptyChat: '发送第一条消息开始对话',
      startConversation: '输入消息开始新话题',
      inputPlaceholder: '输入消息，Enter 发送，Shift+Enter 换行',
      send: '发送',
      stop: '停止',
      streaming: '生成中',
      imageGenerate: '生成图片',
      imageGenerateTooltipDisabled: '未配置图像生成端点',
      imageEndpointMissingHint: '先在模型服务里配置图像端点',
      imagePromptPlaceholder: '描述要生成的图片…',
      imageSize: '尺寸',
      imageCount: '数量',
      imageGenerateAction: '生成',
      imageGenerating: '图片生成中…',
      imageDownload: '下载',
      imagePreview: '预览图片',
      imageSendToChannel: '发到频道',
      imageSending: '正在发到 {channel}',
      imageSent: '已发到 {channel}',
      imageSentBare: '已发到 {channel}（只发了图片）',
      imageSendBare: '只发图片',
      imageSendCaptionTooLong: '说明太长（超过 1024 字），没有发出；可以只发图片',
      imageSendTooLarge: '图片太大，没有发出',
      imageSendUnsupported: '这个格式发不了（例如 WebP），没有发出',
      imageSendHostUnavailable: '通道没连上，没有发出',
      imageSendUnconfirmed: '已发出，但没有收到回执',
      imageSendFailed: '没有发出',
      imagePromptRequired: '请输入图片描述',
      imageFailureInvalidCount: '数量需为 1–4',
      imageFailureInvalidSize: '尺寸只支持 256x256 / 512x512 / 1024x1024',
      imageFailureTooLarge: '生成的图片超过 2MB 上限',
      imageFailureNoEndpoint: '未配置图像生成端点',
      imageFailureInvalidRequest: '图像生成参数不合法',
      imageFailureModelNotFound: '该图像模型不可用',
      imageFailureInvalidResponse: '图像服务返回了无法识别的响应',
      imageEdit: '编辑图片',
      imageEditTooltipDisabled: '未配置图像编辑端点',
      imageEditPromptPlaceholder: '描述要如何修改这张图片…',
      imageEditAction: '开始编辑',
      imageEditSourceTitle: '原图',
      imageEditSourceSession: '从本会话的图片中选择',
      imageEditSourceUpload: '上传图片',
      imageEditSourceRequired: '请选择或上传一张原图',
      imageEditGenerating: '正在编辑图片…',
      imageFailureSourceTooLarge: '原图超过 4MB 上限',
      imageFailureSourceTypeUnsupported: '原图只支持 PNG / JPEG / WebP',
      imageFailureSourceMissing: '原图已不存在，请重新选择',
      imageFailureTopicMissing: '请先创建或选择一个话题',
      pendingMessage: '等待回复',
      generationStopped: '生成已停止',
      modelNotReady: '请先在设置中启用模型服务并配置 API Key',
      hideTopics: '隐藏侧栏',
      showTopics: '显示侧栏',
      deleteMessage: '删除消息',
      copyMessage: '复制消息',
      editMessage: '编辑消息',
      regenerate: '重新生成',
      resendEdited: '发送编辑',
      deleteConversation: '删除会话',
      deleteConversationConfirm: (name) => `确定删除会话“${name}”吗？此操作会删除其中的所有消息。`,
      moreConversationActions: '更多会话操作',
      conversationOperationFailed: '会话操作未完成，请重试。',
      modelRetired: '该模型已下线，请更换模型。',
      modelNotActivated: '该模型未开通，请到供应商控制台开通。',
      modelNotFound: '该模型不存在或已下线，请更换模型。',
      cancel: '取消',
      previousSibling: '上一条分支',
      nextSibling: '下一条分支',
      siblingIndex: '{current} / {total}',
      searchTopic: '搜索话题消息',
      searchResults: '搜索结果',
      assistantSettings: '助手设置',
      saveSettings: '保存设置',
      assistantName: '助手名称',
      assistantPrompt: '系统提示词',
      modelSwitchHint: '模型在助手页顶部的模型选择器里切换。',
      modelSwitchHintInfo: '模型切换说明',
      enableTemperature: '启用温度',
      temperature: '温度',
      streamOutput: '流式输出',
      mcpMode: 'MCP 模式',
      mcpDisabled: '禁用',
      mcpAuto: '自动',
      mcpManual: '手动',
      mcpModeUnavailableHint: '助手的 MCP 执行尚未接入，此处设置暂不生效；需要 MCP 请使用智能体。',
      enableWebSearch: '启用网页搜索',
      webSearchHint: '允许此助手调用当前互联网搜索与网页读取工具。',
      webSearchHintInfo: '联网搜索说明',
      comingSoon: '即将推出',
      mentionedModels: '提及模型',
      mentionedModelsMissingHint: '先选择一个模型',
      webSearchCardTitle: '网页搜索',
      webFetchCardTitle: '网页读取',
      webSearchSources: '来源',
      webSearchRunning: '搜索中',
      webSearchFailed: '搜索失败',
      openSource: '打开来源',
      newAssistantName: (count) => `助手 ${count}`,
      clearMentionedModels: '清除选择',
      mentionedModelSelection: (count) => `已选择 ${count} 个模型`,
      inputbarTools: {
        attachment: '附件',
        'new-topic': '新话题',
        'clear-topic': '清空话题',
        'quick-panel': '快捷面板',
        'mcp-tools': 'MCP 工具',
        'web-search': '网页搜索',
        'context-source': '上下文源'
      },
      library: {
        title: '助手库',
        searchPlaceholder: '搜索助手、提示词或标签',
        importExternal: '外部导入',
        manageAssistants: '管理助手',
        createAssistant: '创建助手',
        install: '安装',
        installed: '已安装',
        updateAvailable: '有更新',
        sourcePlatform: '平台',
        sourceProduct: (name) => `产品：${name}`,
        productGroupsTitle: '产品助手',
        productGroupFallback: '这个产品',
        detailPromptTitle: '提示词',
        addToAssistant: '添加到助手',
        emptyTitle: '没有匹配的助手',
        emptyDescription: '换个分类或关键词再试。',
        importTitle: '导入助手',
        importJson: 'JSON 内容',
        importJsonPlaceholder: '粘贴助手 JSON',
        importFile: '选择文件',
        importClipboard: '从剪贴板读取',
        importUrlDisabled: 'URL 导入需要主进程代理能力，当前版本暂不开放。',
        importSubmit: '导入',
        importSuccess: (count) => `已导入 ${count} 个助手`,
        importFailed: '导入失败，请检查 JSON 格式。',
        createTitle: '创建助手',
        icon: '图标',
        name: '名称',
        namePlaceholder: '输入助手名称',
        prompt: '提示词',
        promptPlaceholder: '输入系统提示词',
        promptGenerate: '提示词生成稍后接入',
        promptGenerateComingSoon: '提示词生成还没上线',
        tokenCount: (count) => `约 ${count} token`,
        knowledgeBase: '知识库',
        knowledgeBaseDisabled: '知识库将在后续平台能力中接入。',
        cancel: '取消',
        create: '创建',
        required: '请填写名称和提示词',
        created: '助手已创建',
        installedMessage: '模板已安装为可编辑助手',
        groups: {
          mine: '我的',
          featured: '精选',
          career: '职业',
          business: '商业',
          tools: '工具',
          language: '语言',
          office: '办公',
          general: '通用',
          writing: '写作',
          programming: '编程',
          emotional: '情感',
          education: '教育',
          creative: '创意',
          academic: '学术',
          design: '设计',
          art: '艺术',
          entertainment: '娱乐',
          life: '生活',
          medical: '医疗',
          game: '游戏',
          translation: '翻译'
        }
      }
    },
    models: {
      providerList: '供应商',
      providerFallback: '供应商',
      providersStaleNotice: '没能更新，下面是上一次读到的供应商列表',
      providerDetail: '供应商配置',
      addProvider: '新增供应商',
      searchProvider: '搜索供应商',
      searchProviderPlaceholder: '搜索模型平台…',
      addProviderAction: '添加',
      addProviderName: '供应商名称',
      addProviderNamePlaceholder: '例如 OpenAI',
      addProviderKey: 'API Key',
      addProviderKeyPlaceholder: '输入 API 密钥',
      addProviderOpenAiBase: 'OpenAI Base URL',
      addProviderAnthropicBase: 'Anthropic Base URL',
      addProviderBasePlaceholder: 'https://example.com',
      addProviderPreset: '从预设创建（可选）',
      addProviderPresetPlaceholder: '选择预设自动填充',
      addProviderDuplicate: (name) => `已存在同名供应商「${name}」`,
      addProviderInvalidBase: '请输入合法的 Base URL',
      providerContextOpen: '打开',
      providerContextEnable: '启用',
      providerContextDisable: '停用',
      providerContextDelete: '删除',
      providerContextSystem: '系统',
      removeProviderConfirm: (name) => `确定删除「${name}」吗？此操作不可撤销，将同时清除其 API Key 与模型列表。`,
      systemProviderCannotDelete: '系统供应商不可删除',
      noMatchedProviders: '没有匹配的供应商',
      noMatchedModels: '没有匹配的模型',
      systemProvider: '系统',
      customProvider: '自定义',
      systemProviderHint: '系统供应商保留在列表中',
      noProviders: '还没有模型供应商',
      apiKey: 'API Key',
      apiKeyPlaceholder: '粘贴 API Key（必填）',
      savedApiKeyPlaceholder: '已保存 API Key，重新输入可替换',
      savedApiKeyMaskHint: '点击输入框即可替换；眼睛查看已保存的 Key（30 秒后自动隐藏）。',
      revealApiKeyFailed: '读取已保存的 Key 失败，请重试。',
      getApiKey: '获取密钥',
      modelCatalog: '模型',
      multipleApiKeysHint: '多个密钥使用逗号分隔',
      showApiKey: '显示密钥',
      hideApiKey: '隐藏密钥',
      enabled: '启用',
      providerEnabled: '已启用',
      providerDisabled: '未启用',
      providerCategories: {
        relay: '中转聚合站',
        domestic: '国内站',
        international: '国际站',
        local: '本地与自托管',
        gateway: '自建网关'
      },
      collapseProviderGroup: '折叠分组',
      expandProviderGroup: '展开分组',
      enabledProviders: '已启用',
      recommendedProviders: '推荐',
      reachabilityDirect: '国内直连',
      reachabilityProxy: '需代理',
      mainlandProxyNotice: '中国大陆用户需通过代理访问此服务。',
      apiEndpoint: 'API 地址',
      agentRuntimeCompatibility: '智能体兼容性',
      saveProvider: '保存',
      removeProvider: '删除',
      testConnection: '检测',
      enableSwitchTitle: '启用/停用（点一下立即生效）',
      providerConsole: '供应商控制台',
      // 模型数量紧挨着下方就有「模型 N」，可达性另有「需代理」徽章 —— 这一行只留 host 与分类。
      providerMetaLine: (host, category) => `${host} · ${category}`,
      providerMoreActions: '更多操作',
      advancedSettings: '高级设置',
      getApiKeyHere: '点击这里获取密钥',
      getKeyFromConsole: '打开控制台获取密钥',
      anthropicEndpoint: 'Anthropic API 地址',
      openAiEndpoint: 'API 地址（OpenAI 兼容）',
      anthropicPreviewLabel: 'Anthropic 预览：',
      chatPreviewLabel: '预览：',
      endpointOverride: '覆盖',
      endpointOverrideRisk: '修改后需与供应商协议一致，否则会出现 401/404',
      endpointNotSet: '未设置',
      fetchModelList: '获取模型列表',
      clearModels: '清空模型',
      clearModelsConfirmTitle: '清空全部模型',
      clearModelsConfirmBody: (count) =>
        `将删除 ${count} 个模型（含预设模型）。删除后不会被预设自动加回；可用「获取模型列表」重新同步。`,
      inUseModelRetired: (model) => `你正在使用的 ${model} 已下线，请更换模型。`,
      modelNameListSeparator: '、',
      inUseModelRetiredCheckedAt: (days) => (days <= 0 ? '今天确认' : `${days} 天前确认`),
      inUseModelRetiredStale: (model, days) =>
        `上次检查（${days} 天前）时不可用：${model}。请重新检查后再决定是否更换。`,
      changeModel: '更换模型',
      modelSearch: '搜索模型',
      modelFilterAll: '全部',
      modelFilterMessages: '支持智能体',
      modelFilterUnknownHint: '未验证的模型不在此列表',
      detectionStatusLabel: (status) => ({
        testing: '测试中…', ok: '成功', failed: '失败', skipped: '跳过', cancelled: '已停止'
      })[status],
      detectionFailedWithReason: (reason) => `失败：${reason}`,
      detectionSkippedWithReason: (reason) => `跳过：${reason}`,
      detectionProtocolFailedTitle: (protocols) => `厂商声明支持但本次实测失败：${protocols}`,
      modelProtocolChipTitle: (protocol, source) => `${protocol} · ${source}`,
      modelProtocolChipThisRunFailed: (protocol, reason, source) =>
        `${protocol} · 本次检测失败：${reason}（${source}，失败不撤销已有结论）`,
      modelProtocolSourceDeclared: '厂商声明',
      modelProtocolSourceEndpoint: '按默认端点推断',
      modelProtocolSourceProbe: '实测通过',
      detectionProtocolCount: (passed, total) => `协议 ${passed}/${total}`,
      detectionProtocolReusedBadge: '复用联通性',
      detectModels: '检测模型',
      detectModelsCount: (count) => `将检测 ${count} 个模型`,
      detectModelsWarning: '会发送真实请求，可能产生少量费用；图片/视频/语音/转录模型会被跳过。',
      detectSessionOnly: '结果只在本会话显示，不落库。',
      detectModeConnectivity: '联通性',
      detectModeConnectivityHint: '每个模型按自己的协议发一次最小请求',
      detectModeConnectivityScope: '覆盖全部文本模型',
      detectModeProtocol: '协议支持',
      detectModeProtocolHint: '只测已录入地址的协议端点',
      detectModeProtocolScope: '仅聊天模型',
      detectProtocolSingleChannel: '该供应商只有 1 条协议可测',
      detectProtocolSummaryPassed: (models) => `协议支持：已测 ${models} 个模型，全部通过`,
      detectProtocolSummaryFailed: (models, failed) => `协议支持：已测 ${models} 个模型，${failed} 项不通`,
      detectModeRequired: '至少选择一个检测项',
      detectProgressTitle: '进度',
      detectProgress: (done, total) => `已完成 ${done}/${total}`,
      detectStartRunning: (done, total) => `检测中 ${done}/${total}`,
      detectStart: '开始',
      detectStop: '停止',
      detectStopped: '已停止',
      detectClose: '关闭',
      modelAvailabilityOk: '可用',
      modelAvailabilityFailed: '不可用',
      modelAvailabilityStale: '待检测',
      modelAvailabilityStaleHint: '配置已变更，等待自动检测',
      modelAvailabilityNeverChecked: '尚未检测',
      modelAvailabilityFailedWithReason: (reason) => `不可用 · ${reason}`,
      modelAvailabilityCheckedAt: (status, checkedAt) => `${status} · 上次检测 ${checkedAt}`,
      detectionRunSummary: (ok, failed, skipped) =>
        `检测完成：成功 ${ok} · 失败 ${failed} · 跳过 ${skipped}`,
      providerNames: {
        silicon: '硅基流动',
        tokenrhythm: '基元律动',
        zhipu: '智谱 AI',
        moonshot: '月之暗面 Kimi',
        dashscope: '阿里云百炼',
        doubao: '火山方舟 · 豆包',
        baichuan: '百川智能',
        stepfun: '阶跃星辰',
        yi: '零一万物',
        hunyuan: '腾讯混元',
        'tencent-cloud-ti': '腾讯云 TI',
        'baidu-cloud': '百度智能云',
        qiniu: '七牛云',
        mimo: '小米 MiMo',
        modelscope: '魔搭 ModelScope',
        ppio: '派欧云 PPIO',
        lanyun: '蓝耘',
        tokenhub: '腾讯云 TokenHub',
        longcat: '美团 LongCat'
      },
      modelRetiredTag: '下线',
      protocolNoticeNone: (provider) =>
        `${provider} 的模型列表不返回协议支持信息。同步模型后请用「检测模型」逐模型探测，否则智能体可能选不到模型。`,
      protocolNoticeDismiss: '关闭提示',
      copyModelId: '复制',
      copyApiKey: '复制密钥',
      copied: '已复制',
      nonChatModelHint: '非聊天模型不会出现在对话模型选择中',
      modelDiscountBadge: '特惠',
      apiAddress: 'API 地址',
      endpointNotConfigured: '未配置端点',
      endpointDefaultBadge: '默认',
      endpointSetDefault: '设为默认',
      endpointAdd: '添加端点',
      endpointDelete: '删除该端点',
      endpointKeepAtLeastOne: '至少保留一个端点',
      endpointKindChat: 'Chat',
      endpointKindResponses: 'Responses',
      endpointKindMessages: 'Anthropic Messages',
      endpointKindGemini: 'Gemini 原生',
      endpointActualRequestLabel: (url) => `实际请求：${url}`,
      endpointGeminiHostPlaceholder: 'https://generativelanguage.googleapis.com',
      endpointGeminiHostHint: '填 Gemini 原生主机名，不是中转站地址',
      requestConfigChatEndpoints: '聊天端点',
      requestConfigImageEndpoints: '图像',
      // 诚实文案：图像端点没有"回落到默认聊天端点"的实现（主进程要求显式地址），留空 = 不启用。
      requestConfigImageGenerationHint: '用于 /images/generations；留空则不启用图像生成',
      requestConfigImageEditHint: '用于 /images/edits；留空则不启用图像编辑',
      requestConfigImageBasePlaceholder: 'Base URL：https://example.com',
      overwrite: '覆盖',
      requestConfig: '请求配置',
      // 「默认」现在是端点行上的独立徽章（写端点清单顺序），名字里不再带默认。
      requestConfigAddEndpoint: '添加端点',
      requestConfigResponses: 'OpenAI Responses',
      requestConfigGemini: 'Gemini',
      requestConfigGeminiNative: 'Gemini（原生）',
      requestConfigImageGeneration: '图像生成',
      requestConfigImageEdit: '图像编辑',
      requestConfigAnthropicEndpoint: 'Anthropic',
      endpointTestAvailable: '可用',
      endpointTestExistsParamError: '端点存在（参数问题）',
      endpointTestExistsAuthFailed: '端点存在但鉴权失败',
      endpointTestExists: '端点存在',
      endpointTestMissing: '路径不存在',
      endpointTestUnreachable: '不可达',
      endpointTestNoModel: '未配置聊天模型，无法测试',
      endpointTestUnsupported: '暂不支持测试',
      requestConfigBaseRequired: 'Base URL 必填',
      close: '关闭',
      modelCostTitle: (context, input, output, cacheRead, currency) =>
        `上下文 ${context} · 输入 ${input}/M · 输出 ${output}/M${cacheRead === null ? '' : ` · 缓存读 ${cacheRead}/M`} · 币种 ${currency}`,
      probeReasonModelNotActivated: '该模型未对你的账号开通，请在供应商控制台开通后重试',
      probeReasonTimeout: '超时',
      probeReasonAuth: '鉴权失败',
      probeReasonRateLimit: '限流',
      probeReasonBalance: '余额不足',
      probeReasonNetwork: '网络错误',
      probeReasonHttp4xx: 'HTTP 4xx',
      probeReasonHttp5xx: 'HTTP 5xx',
      probeReasonOther: '其它错误',
      probeReasonEndpointUnsupported: '该端点不支持此协议',
      probeReasonEndpointMissing: '未配置该协议端点',
      probeReasonNetworkError: '网络错误',
      probeReasonCancelled: '已停止',
      probeSkipNonTextGeneration: '非文本生成模型',
      probeSkipProviderDisabled: '供应商未启用',
      probeSkipNotChatModel: '非聊天模型',
      probeSkipProtocolNotConfigured: '未配置协议端点',
      detectionReasonShortNotActivated: '未开通',
      detectionReasonShortModelNotFound: '模型不存在',
      detectionReasonShortRetired: '已下线',
      detectionReasonShortNoChannel: '无可用渠道',
      detectionReasonShortMissingKey: '缺少密钥',
      typeAll: '全部',
      typeFilterLabel: '模型类型筛选',
      typeDeal: '免费&折扣',
      typeText: '文本',
      typeImage: '图片',
      typeEmbedding: '嵌入',
      typeRerank: '重排',
      typeSpeech: '语音',
      typeTranscription: '转录',
      typeOcr: 'OCR',
      typeVideo: '视频',
      typeVision: '视觉',
      typeReasoning: '推理',
      capabilityToolsTitle: '支持工具调用',
      capabilitySourceInferred: '来源未标注',
      capabilityResponsesTitle: '支持 OpenAI Responses 协议',
      protocolAnthropic: 'Anthropic 协议',
      protocolResponses: 'Responses 协议',
      protocolFilterChat: 'OpenAI Chat',
      protocolFilterResponses: 'OpenAI Responses',
      protocolFilterMessages: 'Anthropic Messages',
      protocolFilterGemini: 'Gemini 原生',
      capabilityReasoningTitle: '推理模型',
      capabilityVisionTitle: '视觉模型',
      capabilityEmbeddingTitle: '嵌入模型',
      capabilityImageTitle: '图片生成',
      capabilityVideoTitle: '视频生成',
      capabilityRerankTitle: '重排（Rerank）',
      capabilitySpeechTitle: '语音合成（TTS）',
      capabilityTranscriptionTitle: '语音转写（ASR）',
      capabilityOcrTitle: 'OCR 模型',
      modelsHeading: '模型',
      showModelFilters: '展开筛选',
      hideModelFilters: '收起筛选',
      cancel: '取消',
      selectAll: '全选',
      deselectAll: '取消全选',
      pickerSearchPlaceholder: '搜索模型或厂商…',
      pickerSelectModel: '请选择模型',
      pickerClearSelection: '清除选择',
      pickerFilters: '筛选',
      pickerFilterCategories: '分类',
      pickerFilterProtocols: '协议',
      pickerClearFilters: '清除筛选',
      pickerFilteredCount: (count) => `已筛选 · ${count} 个结果`,
      pickerCategoryVision: '视觉',
      pickerCategoryAudio: '音频',
      pickerCategoryVideo: '视频',
      pickerCategoryReasoning: '推理',
      pickerCategoryTools: '工具',
      pickerCategoryDeal: '折扣&免费',
      pickerTagDiscount: '折扣',
      pickerEmptyNoModels: '还没有可用模型',
      pickerEmptyNoMatch: '无匹配模型',
      pickerEmptyNoMessages: '没有支持 Messages 协议的模型',
      pickerEmptyNoMessagesHint: '请在模型服务为模型配置 Anthropic 端点，或检测模型是否支持 messages',
      pickerEmptyNoImage: '没有支持图像生成的模型',
      pickerEmptyNoImageHint: '请在模型服务配置图像生成端点',
      pickerEmptyRetiredOnly: '可用模型均已下线',
      pickerConfigureCustomModel: '配置自定义模型',
      pickerMessagesHint: (model) => `「${model}」不支持 Messages，建议更换`,
      pickerImageHint: (model) => `「${model}」不支持图像生成，建议更换`,
      pickerConstraintHint: (model) => `「${model}」不在当前可选范围，建议更换`,
      pickerProviderDisabledHint: (model) => `「${model}」所属厂商已停用，建议更换`,
      connectionCheckTitle: '连接检查',
      connectionCheckModel: '检查模型',
      connectionCheckApiKey: 'API Key',
      connectionCheckStart: '开始检查',
      connectionCheckOrdinaryChat: '普通聊天',
      connectionCheckGeminiNative: 'Gemini（原生）',
      connectionCheckDirect: 'Claude Code 直连',
      connectionCheckGateway: 'Claude Code Gateway',
      connectionCheckFinal: '智能体最终结论',
      connectionCheckAgentReady: '智能体运行时可用',
      connectionCheckAgentNotReady: '智能体运行时不可用',
      connectionCheckAgentMixed: '普通聊天可用，但智能体运行时尚未就绪',
      connectionCheckAgentUsableDirect: '智能体可用（直连 Anthropic 协议）',
      connectionCheckAgentUsableGateway: '智能体可用（经模型网关转换）',
      connectionCheckAssistantUsable: '助手可用（普通聊天通过）',
      connectionCheckGatewayRequired: '需开启模型网关后可用',
      connectionCheckProbeTimeout: '直连探测超时（模型可能较慢，请重试）',
      connectionCheckAgentUnconfirmedTimeout: '暂无法确认（直连超时）· 可重试或开启网关',
      connectionCheckOptionalRuntimeDisabled: '该模型未启用 Claude Code 运行时（可选，不影响智能体对话）',
      connectionCheckOptionalGatewayDisabled: '模型网关未开启（可选，不影响智能体对话）',
      connectionSucceeded: '连接成功',
      connectionFailed: '连接失败',
      connectionReady: '配置已就绪，可以进行真实连接测试',
      connectionNeedsConfig: '请先启用供应商并填写 API Key',
      noChatModelForConnectionCheck: '请先添加至少一个聊天模型',
      connectionCheckProviderStatus: '供应商',
      connectionCheckStatusEnabled: '已启用',
      connectionCheckStatusDisabled: '已停用',
      connectionCheckEnableProvider: '启用',
      connectionCheckDetailPrefix: '原始信息：',
      connectionCheckIrrelevantHint: '不影响普通聊天',
      connectionCheckReasonProviderDisabled: '供应商当前是停用状态，请在上方启用后重试。',
      connectionCheckReasonMissingApiKey: '还没有可用的 API Key，请先填写并保存。',
      connectionCheckReasonUnauthorized: '供应商拒绝了这把 Key（401/403），请确认 Key 有效且有该模型权限。',
      connectionCheckReasonDns: '域名解析失败，请检查 API 地址拼写、DNS 或网络。',
      connectionCheckReasonRefused: '连接被拒绝，请确认地址与端口可访问（本地服务是否已启动）。',
      connectionCheckReasonTimeout: '请求超时，请检查网络或代理。',
      connectionCheckReasonTls: 'TLS/证书校验失败，请检查证书与代理。',
      connectionCheckReasonProxy: '代理连接失败，请检查系统/自定义代理设置。',
      connectionCheckReasonModelNotFound: '模型 id 无效，或该账号没有这个模型的权限。',
      connectionCheckReasonHttp: (status) => `供应商返回 HTTP ${status}，请按状态码排查。`,
      connectionCheckReasonForbidden: '供应商拒绝访问（403），请确认这把 Key 有该模型权限。',
      connectionCheckReasonNotFound: '接口不存在（404），请检查 API 地址是否写错。',
      connectionCheckReasonServerError: '供应商服务端错误（5xx），请稍后重试。',
      connectionCheckReasonInvalidResponse: '供应商返回了无法识别的响应，请检查 API 地址或代理。',
      connectionCheckReasonUnknown: '检查失败，原因无法判定（见原始信息）。',
      connectionCheckReasonRateLimited: '供应商限流或过载，请稍后重试',
      connectionCheckReasonProtocolUnsupported: '该模型不支持 Anthropic 协议（/v1/messages）',
      connectionCheckReasonProtocolUnsupportedHint:
        '智能体/Claude Code 需要该协议：请开启模型网关做协议转换，或改用支持 messages 的模型。',
      connectionCheckReasonModelRetired: '该模型已下线（供应商已停止提供），请改用其它模型',
      connectionCheckAgentNeedsAnthropicEndpoint: '该供应商未配置 Anthropic 端点，智能体运行时不可用',
      connectionCheckAgentNeedsAnthropicEndpointHint: '不影响普通聊天；需要智能体请配置 Anthropic 端点或开启模型网关。',
      connectionCheckReasonModelUnavailable: '该模型当前无可用渠道（可能未开通或渠道故障）',
      connectionCheckReasonGeminiNativeMissing: '未配置 Gemini 原生端点，请在上方「API 地址」填写主机名（如 https://generativelanguage.googleapis.com）。',
      connectionCheckReasonAccountBalance: '账户余额/额度不足，请到供应商控制台充值',
      connectionCheckReasonGatewayDisabled: '模型网关未启用',
      connectionCheckReasonModelRuntimeDisabled: '该模型未启用 Claude Code 运行时',
      connectionCheckGatewayDisabledHint: '开启后才能用 Claude Code 网关路由；不影响普通聊天',
      connectionCheckEnableModelGateway: '开启网关',
      connectionCheckEnvironment: '环境',
      connectionCheckProxy: '代理',
      connectionCheckProxyDirect: '直连（未使用代理）',
      connectionCheckProxySystem: '跟随系统',
      connectionCheckProxyCustom: '自定义',
      connectionCheckTargetHost: '目标 Host',
      connectionCheckNetworkDiagnosis: '网络诊断',
      connectionCheckNetworkDiagnosisNone: '本次检查没有归类到网络类失败。',
      connectionCheckProxyNote: '浏览器能打开不代表应用能连：应用请求走平台代理设置。',
      connectionCheckNetworkFailureHint: (mode) => `当前为${mode}；若浏览器能访问而应用不能，请改用自定义代理或检查系统代理。`,
      connectionCheckCustomProxyFailureHint: (host) => `已配置自定义代理但仍失败：请确认该代理能访问 ${host}（部分代理按域名分流）。`,
      connectionCheckOpenProxySettings: '去设置代理',
      fetchModelsFailed: '获取模型列表失败：',
      retry: '重试',
      modelSyncReasonNetwork: '网络错误，请检查网络或代理。',
      modelSyncReasonInvalidBaseUrl: 'API 地址无效，请检查地址格式。',
      modelSyncReasonProviderNotFound: '供应商不存在，请刷新后重试。',
      modelSyncReasonModelListUnsupported: '该供应商不支持模型列表，请手动添加',
      modelSyncReasonUnknown: '未知错误，请重试。',
      runtimeNotEnabledHint: '该模型未启用 Claude Code 运行时（可选，不影响智能体对话）',
      modelSyncNeedsApiKey: '先填写 API Key',
      modelSyncInProgress: '同步中…',
      models: '模型列表',
      modelId: '模型 ID',
      modelName: '模型名称',
      addModel: '添加模型',
      editModel: '编辑模型',
      testModel: '测试此模型',
      saveModel: '保存',
      removeModel: '移除',
      pinModel: '置顶模型',
      unpinModel: '取消置顶模型',
      freeModel: '免费模型',
      freeModelHint: '仅作为筛选与展示标记，不修改价格；关闭后按价格自动判定。',
      freeModelAutoHint: '该模型价格已为 0，自动判定为免费。',
      modelFreeTag: '免费',
      noModels: '还没有模型',
      ungroupedModels: '未分组',
      syncModels: '同步模型',
      modelSyncTitle: '同步模型列表',
      modelSyncAdded: '远端新增模型',
      modelSyncMissing: '本地缺失于远端',
      modelSyncLocalSurplus: '本地多余（预设已变更）',
      modelSyncLocalSurplusHint: '这些模型已不在当前预设清单中；勾选后会从本地删除，取消勾选则保留。',
      modelSyncStaleHint: (count) => `${count} 个模型已不在当前预设中，可在「获取模型列表」里清理`,
      modelSyncApply: '应用变更',
      modelSyncApplied: '模型同步已应用',
      modelSyncAppliedSummary: (added, updated, removed) => `新增 ${added} · 更新 ${updated} · 移除 ${removed}`,
      modelRemovedNotice: (count) => `已移除 ${count} 个模型`,
      modelsClearedToast: (count) => `已清空 ${count} 个模型`,
      modelSyncFailed: '模型同步失败',
      modelSyncUpToDate: '模型已是最新',
      modelSyncUpToDateHint: '远端模型列表和本地配置没有差异',
      modelSyncRemovedHint: '以下模型在远端列表中没有返回，只有确认后才会从本地移除。',
      modelSyncAddSummary: '新增 {selected}/{total}',
      modelSyncRemoveSummary: '移除 {selected}/{total}',
      modelTypeCapabilities: '模型类型',
      modelChatProtocol: '请求协议',
      chatProtocolDefault: '默认（chat/completions）',
      chatProtocolChatCompletions: 'OpenAI Chat（chat/completions）',
      chatProtocolResponses: 'OpenAI Responses',
      chatProtocolGemini: 'Gemini 原生',
      chatProtocolMessages: 'Anthropic Messages',
      chatProtocolEndpointMissing: '未配置端点',
      chatProtocolToolHint: '非默认协议暂不支持工具调用，网页搜索在这个模型上不可用',
      agentProtocolSupport: 'Agent 协议支持',
      chat: '聊天',
      vision: '视觉',
      embedding: '嵌入',
      tools: '工具',
      reasoning: '推理',
      imageGeneration: '图片',
      videoGeneration: '视频',
      rerank: '重排',
      speech: '语音',
      transcription: '转录',
      ocr: 'OCR',
      claudeCodeAgent: 'Claude Code 智能体',
      openaiAgents: 'OpenAI Agents',
      newProviderName: '新模型供应商'
    },
    preferences: {
      language: '语言',
      displayStyle: '显示风格',
      timeZone: '时区',
      timeZoneFollowSystem: '跟随系统',
      timeZoneSearch: '搜索时区',
      timeZoneUnavailable: '无法读取系统时区，暂时按 UTC 显示。',
      timeZoneOpenTimesHint: '开盘时刻按这里选择的时区计算',
      timeZoneOpenTimesHintInfo: '时区说明',
      proxyMode: '代理模式',
      proxyAddress: '代理地址',
      proxyBypassRules: '代理绕过规则',
      proxyRequestHint: '应用请求走这里的代理设置；浏览器能打开不代表应用能连。',
      proxyRequestHintInfo: '代理设置说明',
      proxySelfTest: '测试代理',
      proxySelfTestRunning: '测试中…',
      proxySelfTestPassedViaProxy: (status, seconds) => `已通过代理到达目标站点（HTTP ${status} · ${seconds}s）`,
      proxySelfTestReachable: (status, seconds) => `能连到目标站点（HTTP ${status} · ${seconds}s）`,
      proxySelfTestNotApplied: (resolvedProxy) =>
        `代理自检：未生效（设置为代理，但网络栈解析为「${resolvedProxy}」，这次没有走代理）`,
      proxySelfTestProxyNotRunning: (endpoint) =>
        `代理自检：失败（本机代理 ${endpoint} 没有响应：代理没启动，或端口不对）`,
      proxySelfTestLocalNetwork: '本机网络不通：不经代理的对照探针也失败了',
      proxySelfTestLocalNetworkHint: '先确认这台机器能上网（Wi-Fi / 网线 / VPN）；代理地址与端口等网络恢复后再核。',
      proxySelfTestProxyAfterProbe: (endpoint) => `本机网络是通的，但连不上代理服务器本身（${endpoint}）`,
      proxySelfTestProxyAfterProbeHint: '对照探针已确认这台机器能上网：请核对代理地址与端口。',
      proxySelfTestCauseUnknownHint: '这次没拿到对照结果，暂时判断不了原因；可以重试一次。',
      proxySelfTestProxyAnsweredBadly: (sentence) => `经代理请求失败：代理端点连得上，但代理自身返回了错误（${sentence}）`,
      proxySelfTestUnattributable: (endpoint) => `连不上代理服务器本身（${endpoint}）；原因待查`,
      // 自检的目标是 Google，不是供应商：带状态的失败句只说「目标站」，绝不出现「供应商」。
      proxySelfTestTargetReturnedBad: (status) => `目标站返回 HTTP ${status}，请按状态码排查。`,
      proxySelfTestTargetRejected: (status, host) => `已连到目标站点，站点要求鉴权（HTTP ${status}）· ${host}`,
      proxySelfTestAuthenticationHint: '这条自检不带 Key，401 属正常；与代理是否生效无关。',
      proxySelfTestTargetDenied: (status, host) => `已连到目标站点，站点拒绝了请求（HTTP ${status}）· ${host}`,
      proxySelfTestDeniedHint: '请求到达了站点、被站点挡下（可能不允许无凭据访问或触发了防护）；与代理是否生效无关。',
      proxyRejectedEmpty: '请先填写代理地址。',
      proxyRejectedUnsupportedProtocol: '代理地址只支持 http、https、socks5 三种协议，请写成 `http://主机:端口`。',
      proxyRejectedUnparsable: '代理地址格式不对，请写成 `http://主机:端口` 或 `socks5://主机:端口`。',
      proxyRejectedBypassRule: (rules) =>
        `这几条绕过规则写法不受支持：${rules}。只支持主机名、\`*.域名\`、\`<local>\` 和 \`*\`，不支持端口与 CIDR。`,
      proxySocks5Implicit: '未写协议，按 socks5 解释；若你的代理是 HTTP，请写成 `http://主机:端口`。',
      proxyAddressPlaceholder: '例如 socks5://127.0.0.1:6153',
      proxyBypassPlaceholder: 'localhost,127.0.0.1,::1',
      proxySystem: '系统代理',
      proxyCustom: '自定义代理',
      proxyNone: '不使用代理',
      chinese: '中文',
      english: 'English',
      system: '跟随系统',
      light: '浅色',
      dark: '深色',
      version: {
        current: '当前版本',
        latest: '最新版本',
        unknown: '未知',
        check: '检查更新',
        justChecked: '刚查过',
        autoCheck: '启动时检查更新',
        // 原来那句「同一个 UTC 自然日最多查一次；应用不会自己下载或安装。」是自证清白式的解释，
        // 用户两次说它是废话；现在只留最短的事实，和开关排在同一行右端（见 VersionCheckRow）。
        autoHint: '每天最多一次',
        autoOffLine: '自动检查已关闭。要现在查一次，点右边「检查更新」。',
        // 定稿句（需求 §3.1 / 原型 297 行）：不给地址，所以「到 Releases 页下载」是读者唯一能自救的一条路。
        // 与「上次检查：{时刻}」合成一行（时间在前、`·` 连接）：药丸已经说了「暂时查不到」，
        // 这句要补的是「这不代表没有新版本」——丢了它就是把「拿不到」说成「没有」。
        unavailableLine: '这不代表没有新版本。',
        lastCheckedAt: (time) => `上次检查：${time}`,
        pill: {
          upToDate: '已是最新',
          available: '有新版本',
          unavailable: '暂时查不到',
          checking: '正在检查',
          notChecked: '还没检查',
          autoOff: '未开启自动检查'
        }
      }
    },
    about: {
      title: '关于我们',
      tagline: '本地优先的 AI 工作台 · 平台 + 可拆卸模块',
      settingsWithUpdate: '设置，有新版本可用',
      action: {
        update: '立即更新',
        updateAvailable: '有新版本可用，打开关于我们',
        updateToVersion: (version) => `有新版本 ${version}`,
        updateNoVersion: '有新版本',
        updateToVersionLabel: (version) => `有新版本 ${version}，打开关于我们`
      },
      links: {
        changelog: '更新日志',
        docs: '帮助文档',
        site: '官网',
        feedback: '反馈问题',
        actionView: '查看',
        actionFeedback: '反馈',
        openFailed: '打不开浏览器，可以稍后再试。'
      },
      notes: {
        title: '更新说明',
        truncated: '正文过长，已显示开头部分；完整内容见更新日志'
      }
    },
    notifications: {
      deliveryReason: {
        desktopDisabled: notificationCopy['en-US']['notification.deliveryReason.desktopDisabled'],
        pushUnavailable: notificationCopy['en-US']['notification.deliveryReason.pushUnavailable'],
        systemUnsupported: notificationCopy['en-US']['notification.deliveryReason.systemUnsupported'],
        handedToSystem: notificationCopy['en-US']['notification.deliveryReason.handedToSystem'],
        sendFailedUnknown: notificationCopy['en-US']['notification.deliveryReason.sendFailedUnknown'],
      },
      channelsHeading: '投递渠道',
      channelsDescription: '控制平台如何分发消息。这里的开关是平台级配置，会影响所有产品的通知展示方式。',
      scopeNote: '建议至少保留一个轻量渠道。桌面通知适合离开应用时接收提醒，高优先级弹窗适合需要立即处理的事件。',
      desktopEnabled: '桌面通知',
      desktopDescription: '通过系统桌面通知提醒你，不要求应用当前保持在前台。',
      toastEnabled: '应用内提示',
      toastDescription: '在应用内显示轻量横幅，适合日常运行状态与普通提醒。',
      popupEnabled: '高优先级弹窗',
      popupDescription: '为高优先级事件提供更明显的应用内弹窗提示。',
      bell: '通知',
      bellUnread: (count) => `${count} 条未读通知，打开通知中心`,
      centerTitle: '通知',
      footerInfoCenter: '不能逐条关；读过的可以清掉，超过保留期的自动清理。',
      footerInfoLine: '都会记进通知中心。该弹桌面的会弹到桌面，同一件事不会重复。',
      footerInfoHint: '本机只打扰一次：桌面开着就弹桌面、不再在应用内重复；只有「桌面关着、这台机器不支持桌面通知、发送报错」这三种情况才改在应用内提示。系统里关掉通知这件事我们读不到，也不会因此重复弹一次。推送到频道按上面「推送提醒」里的逐项开关决定，还要频道已启用且可用。',
      centerUnreadGroup: '未读',
      centerEarlierGroup: '已读',
      centerMarkAllRead: '全部标为已读',
      centerOpenSettings: '去设置',
      centerMarkRead: '标为已读',
      centerReadDone: '已全部标为已读',
      centerDeleteRead: '删除已读',
      centerDeleteReadConfirm: '删除所有已读通知？此操作不可撤销；未读通知不会被删除。',
      centerDeleteReadDone: (count) => `已删除 ${count} 条已读通知`,
      centerDeleteReadEmpty: '没有已读通知可删。',
      centerCancel: '取消',
      sendTest: '发送测试通知',
      sendTestSent: '已发送：右上角会出现一条横幅，六秒后自己消失；点它打开通知中心。',
      sendTestToastOff: '已发送：应用内提示关着，所以右上角不会出现横幅。这条已经进了通知中心，点铃铛可以看到。',
      sendTestFailed: '没发出去：这条通知没有写进记录，请稍后再试一次。',
      sendTestDesktopQueued: '桌面通知已交给系统；没有弹出横幅，多半是系统静音或没放行。',
      sendTestDesktopFailed: (reason) => `桌面通知没发出去：${reason}`, 
      toastClose: '关闭这条通知',
      desktopSystemGateHint:
        '横幅由系统弹出，我们读不到系统里的通知开关；没看到横幅，就去「系统设置 › 通知 › 观潮」打开允许通知，再点一次「发送测试通知」。',
      desktopPermissionGranted: '系统已放行桌面通知',
      desktopPermissionDenied: '系统通知没有放行，去 系统设置 › 通知 › MacroBay 打开',
      desktopPermissionUnknown: '暂时无法确认系统是否放行',
      desktopPreferenceKept: '这里的选择会被保留，系统放行后生效。',
      channelBlockedAdapterNotSupported: '这一类频道不能用来发通知，换一个已接入的类型。',
      channelBlockedCredentialMissing: '这个频道还没填凭据，在频道设置里填好才能发消息。',
      channelBlockedNotEnabled: '这个频道没有启用，或者没有启动起来，在频道设置里启用它。',
      sendTestHint:
        '这条只用来验证链路：它不代表任何业务事实。桌面横幅能不能出现由系统决定；没看到就按上面那句去系统设置放行，再点一次。',
      centerRecordedGroup: '仅记录',
      centerExpand: '展开',
      centerCollapse: '收起',
      centerEmptyHint: '失败与系统问题会出现在这里。',
      centerStaleNotice: '刚才没能刷新，下面是上次读到的内容。',
      centerReload: '重新加载',
      centerLinkFailed: '这条链接没能打开，稍后再试一次。',
      centerUnknownHint: '批量操作先不可用：通知现在读不到。',
      /**
       * 通知详情里那一行「海报」（#46）：键在一处，句子由壳用。
       * 四态词不带参数（`StatusPill` 只收 `labelKey`），数字紧跟药丸之后用 `counts.*`。
       */
      detail: {
        back: '返回',
        entry: '详情',
        group: '送达',
        text: '文字',
        state: {
          sent: '已发送',
          unconfirmed: '等回执',
          failed: '未发送',
        },
        poster: {
          label: '海报',
          state: {
            noImage: '这一版没有图',
          },
          counts: {
            all: (count) => `${count} 条通道`,
            partial: (failed, total) => `${failed}/${total}`,
          },
          value: {
            separator: '·',
          },
          reason: {
            timeout: '出图超时',
            renderFailed: '出图失败',
            tooLarge: '图太大',
            channelRefused: '通道未收下',
            channelUnavailable: '通道不可用',
            imageUnavailable: '图没能取到',
            multiple: '多个原因',
          },
          hint: {
            unsupportedChannels: (count) => `${count} 个通道不支持图片，未计入`,
            channelLine: (channel, reason) => `${channel}：${reason}`,
          },
        },
      },
    },
    webSearch: {
      title: '网页搜索',
      subtitle: '给助手用的联网搜索与网页读取。',
      general: '通用',
      searchProviders: '搜索供应商',
      fetchProviders: '网页读取供应商',
      defaultBadge: '默认',
      defaultCapabilities: '设为默认能力',
      defaultCapabilitiesHint: '把这家的哪些能力设为默认',
      defaultCapabilitiesMovedHint: '默认能力在「通用设置」里配置。',
      deferredBadge: '未接入',
      moreProviders: (count) => `更多供应商（${count} 未接入）`,
      railNoteTitle: '说明',
      railGroupsHint: '同一供应商可同时出现在两组；「默认」按所在组的能力显示。',
      railNote: '「未接入」= 已规划、当前版本还不能用；默认供应商用于所有助手，单个助手可在其设置里覆盖。',
      enabled: '已启用',
      disabled: '未启用',
      providerSettings: '供应商设置',
      generalSettings: '通用设置',
      searchWithDate: '附加当前日期',
      searchWithDateHint: '让模型知道「今天」是哪天；不影响历史 asOf 查询',
      maxResults: '最大结果数',
      maxResultsHint: '一次搜索最多返回几条（1–10）',
      defaultSearchProvider: '默认搜索供应商',
      defaultSearchProviderHint: '单个助手可覆盖',
      defaultFetchProvider: '默认网页读取供应商',
      defaultFetchProviderHint: '抓取网页正文用',
      summaryDefaultSearch: '搜索默认',
      summaryFetch: '读取默认',
      summaryMaxResults: '最多',
      summaryResultUnit: '条',
      summaryCutoff: '截断',
      summaryBlacklist: '黑名单',
      summaryBlacklistUnit: '条',
      summaryWithDate: '附加日期',
      summaryOn: '开',
      summaryOff: '关',
      policyTab: '策略',
      providersTab: '供应商',
      savePolicy: '保存',
      defaultProvidersSection: '默认供应商',
      defaultProvidersHint: '只列「已启用」的供应商；未启用项置灰并注明原因',
      defaultSearchRow: '搜索默认',
      defaultFetchRow: '读取默认',
      resultsSection: '结果',
      providerOptionReason: (name, reason) => `${name}（${reason}）`,
      optionMissingKey: '缺 Key',
      providerFilterAll: '全部',
      providerFilterSearch: '搜索',
      providerFilterFetch: '读取',
      providerFilterDisabled: '未启用',
      providerTableName: '名称',
      providerTableCapabilities: '能力',
      providerTableStatus: '状态',
      providerTableDefault: '默认',
      providerTableCredentials: '凭据',
      defaultSearchBadge: '搜索默认',
      defaultFetchBadge: '读取默认',
      defaultReadonlyHint: '只读：在「策略」里修改默认供应商。',
      credentialKeySaved: (count) => (count ? `Key 已保存（${count} 位）` : 'Key 已保存'),
      credentialKeyMissing: 'Key 未配置',
      credentialBasicSaved: 'Basic Auth 已保存',
      credentialBasicMissing: 'Basic Auth 未配置',
      credentialNone: '无需凭据',
      configureProvider: '配置',
      deferredProviderHint: '已规划，当前版本还不能用。',
      drawerTitle: (name) => `配置 · ${name}`,
      drawerDefaultHint: '只读：默认能力在「策略」里设置',
      drawerDefaultHintInfo: '默认能力说明',
      toggleImmediateHint: '点一下立即生效',
      builtinApiHost: '内置地址，不可改',
      capabilityJoin: ' · ',
      searchUnavailableDisabled: '搜索不可用：默认供应商未启用',
      searchUnavailableMissingKey: '搜索不可用：缺少 API Key',
      searchChainTitle: '搜索链',
      searchChainEmpty: '还没有可用的搜索提供方',
      searchStatusAvailable: '可用',
      searchStatusFreeQuotaExhausted: '免费额度用尽',
      searchStatusTemporarilyUnavailable: '暂时不可用',
      searchStatusCredentialUnavailable: '凭据不可用',
      searchStatusPaidBalanceInsufficient: '余额不足',
      searchStatusInactive: '未激活',
      searchStatusUnconfigured: '未配置',
      searchStatusDisabled: '未启用',
      searchResetAt: (time) => `恢复时间：${time}`,
      searchInactiveHint: '去模型设置启用',
      credentialManagedByModel: '由模型设置管理',
      fetchUnavailableDisabled: '网页读取不可用：默认供应商未启用',
      fetchUnavailableMissingKey: '网页读取不可用：缺少 API Key',
      compression: '内容压缩',
      compressionMethod: '方式',
      compressionMethodHint: 'RAG 压缩后续接入',
      compressionNone: '不压缩',
      compressionCutoff: '截断',
      compressionRagDeferred: 'RAG（未接入）',
      cutoffLimit: '截断长度',
      cutoffLimitHint: '超过后截断，避免把整页塞进模型',
      cutoffUnit: '截断单位',
      cutoffChars: '字符',
      cutoffTokens: 'Token',
      compressionEffect: (limit, unit) => `效果：单页正文超过 ${limit} ${unit} 时会被截断，前 ${limit} ${unit} 交给模型。`,
      blacklist: '结果黑名单',
      blacklistDomains: '域名',
      blacklistPlaceholder: '输入域名后回车，例如 example.com / *.example.com',
      blacklistHint: '命中的结果在传给模型前被过滤',
      removeTag: (tag) => `删除 ${tag}`,
      subscriptionsDeferred: '订阅源同步是后续能力，当前版本仅保留设置结构。',
      apiKey: 'API Key',
      getApiKey: '获取 API Key',
      docs: '文档',
      fetchApiHostNote: '内置直连抓取，无需填写地址',
      apiKeyRequiredHint: '必填，用于鉴权',
      invalidApiKeyError: (status) => `API Key 无效或已过期（${status}）`,
      missingApiKey: 'API Key 缺失或无效',
      apiKeyPlaceholder: '粘贴 API Key（必填）',
      savedApiKeyPlaceholder: '已保存 API Key，留空则保留',
      savedApiKeyMaskHint: '完整 Key 不会显示（安全策略）；如需更换请重新输入。',
      savedKeyLength: (count) => `已保存（${count} 位）`,
      invalidApiKeyWithLength: (status, count) =>
        `API Key 无效或已过期（${status}）· 当前已保存 ${count} 位，请确认完整复制`,
      invalidApiKeyCheckHint: '请确认完整复制（Jina/Tavily 的 Key 较长），或先重新生成再粘贴。',
      providerResponseInvalid: '供应商返回的不是 JSON（可能缺少 Accept 头或该端点不支持该能力）。',
      noApiKeyHint: '尚无 Key',
      showApiKey: '显示 API Key',
      hideApiKey: '隐藏 API Key',
      replaceApiKey: '替换 Key',
      editApiKey: '编辑 API Key',
      clickToReplace: '点击可替换 Key',
      revealApiKeyFailed: '读取已保存 Key 失败，已保持掩码。',
      revealApiKeyUnavailable: '当前版本缺少读取已保存 Key 的接口，关掉应用再打开即可恢复。',
      copyApiKey: '复制密钥',
      apiKeyCopied: '已复制',
      revealApiKeyBridgeFailed: '没能连上主进程，可以重试。',
      revealApiKeyMissing: '没有找到已保存的 Key（可能已被移除）。',
      retry: '重试',
      apiKeyRevealedHint: '完整 Key 已显示，30 秒后自动隐藏（失焦也会隐藏）。',
      removeApiKey: '移除 Key',
      removeApiKeyConfirm: '移除后需要重新填写，确定移除？',
      removeApiKeyConfirmAction: '确认移除',
      cancel: '取消',
      apiHost: 'API 地址',
      engines: '搜索引擎',
      enginesPlaceholder: '多个引擎用逗号分隔',
      basicAuthUsername: 'Basic Auth 用户名',
      basicAuthPassword: 'Basic Auth 密码',
      enableProvider: '启用供应商',
      checkProvider: '检查供应商',
      checkingProvider: '检查中',
      checkSucceeded: '检查通过',
      checkFailed: '检查失败',
      saveProvider: '保存供应商',
      saveKeyAndAdvanced: '保存 Key 与高级设置',
      savedImmediately: (enabled) => (enabled ? '已启用' : '已停用'),
      unsavedChanges: '有未保存修改',
      saveFailed: '保存失败',
      toggleSaveFailed: '开关保存失败',
      defaultSaveFailed: '默认能力保存失败',
      saveSettings: '保存设置',
      saved: '已保存',
      unsaved: '未保存',
      loadFailed: '网页搜索设置加载失败',
      noProviders: '没有可用供应商',
      providerDisabledHint: '此供应商已规划，当前版本还不能用。',
      currentInternetOnly: '网页搜索只查询当前互联网，不用于可回放历史证据。',
      capabilitySearchKeywords: '关键词搜索',
      capabilityFetchUrls: '网页读取',
      capabilitySearchShort: '搜索',
      capabilityFetchShort: '读取',
      endpoint: '端点',
      phaseAvailable: '已接入',
      phaseAvailableHint: '表示该供应商已接入，不代表已配置可用。',
      phaseDeferred: '未接入'
    },
    storageCache: {
      title: '存储与缓存',
      subtitle: '只治理可重建的派生缓存；凭证、消息和源数据不在此列。',
      loading: '正在加载缓存…',
      refresh: '刷新',
      dryRun: '预演模式',
      dryRunHint: '只预览结果，不删除',
      metaSummary: (caches, size, clearable, sensitive) =>
        `${caches} 个缓存 · 总计 ${size} · ${clearable} 个可清理${sensitive > 0 ? ` · ${sensitive} 个含用户内容` : ''}`,
      columnName: '缓存',
      columnSize: '体积',
      columnRecords: '记录',
      columnStatus: '状态',
      columnUpdated: '最近更新',
      columnActions: '操作',
      clear: '清理',
      compact: '压缩',
      recheck: '重新检查',
      recheckFailed: '重新检查失败',
      flagSensitive: '含用户内容',
      filterEmpty: '此分类下没有缓存',
      emptyValue: '暂无',
      ownerPlatform: '平台',
      ownerProduct: (productId) => `产品：${productId}`,
      tabAll: '全部',
      tabPlatform: '平台',
      tabAiRuntime: 'AI 运行时',
      tabProducts: '产品',
      tabDerivedData: '派生数据',
      categoryPlatform: '平台',
      categoryAiRuntime: 'AI 运行时',
      categoryProduct: '产品',
      categoryDerivedData: '派生数据',
      statusReady: '可用',
      statusEmpty: '为空',
      statusInspectionFailed: '检查失败',
      statusSucceeded: '成功',
      statusFailed: '失败',
      statusSkipped: '跳过',
      neverInspected: '尚未检查',
      fieldKind: '形态',
      fieldDurability: '耐久性',
      fieldSensitivity: '敏感性',
      fieldLastUpdated: '最近更新',
      fieldRecordCount: '记录数',
      fieldSize: '体积',
      fieldWarnings: '影响提示',
      fieldBackupPolicy: '备份策略',
      operationFailed: '缓存操作失败',
      errorReasonNotFound: '这个缓存已经不在了',
      errorReasonNotClearable: '这类缓存不允许清理',
      errorReasonNotCompactable: '这类缓存不支持压缩',
      errorReasonInProgress: '上一次操作还没结束',
      errorReasonDenied: '没有权限执行这个操作',
      errorReasonProviderFailed: '清理或压缩时缓存自己报错了',
      errorReasonInspectionFailed: '这次检查没有完成',
      errorReasonRequiresProduct: '需要先安装对应的模块',
      errorReasonRuntimeActive: '应用正在使用这块缓存，先停掉再操作',
      errorReasonUnavailable: '这次没拿到具体原因',
      staleDataNotice: '没能更新，下面是上次读到的数据。',
      confirmClear: (name) => `确认清理缓存“${name}”？`,
      confirmCompact: (name) => `确认压缩缓存“${name}”？`,
      confirmSensitiveClear: '该缓存包含用户内容或敏感引用，清理后需要重新生成这些派生结果。',
      confirmSensitiveCompact: '该缓存可能删除派生记录以回收体积，请确认你理解压缩影响。',
      confirmDerivedWarning: '这里只会操作已注册的派生缓存，不会删除产品真值数据或凭证。',
      confirmDryRunHint: '当前为试运行，只会预演结果，不会真正删除内容。',
      historyTitle: '操作记录',
      historyEmpty: '还没有操作记录',
      historyColumnCache: '缓存',
      historyUnknownCache: '已移除的缓存',
      historyColumnOperation: '操作',
      historyColumnResult: '结果',
      historyColumnTime: '时间',
      quarantineTitle: '隔离副本',
      quarantineWhat: '读到损坏的存储文件时，应用会把原文按时间戳留一份副本，便于事后追查。副本不参与读取；删掉它不会影响正在使用的设置或数据，只会失去这份追查依据。',
      quarantineWhatAria: '隔离副本说明',
      quarantineEmpty: '当前没有隔离副本。读到损坏的存储文件时，原样副本会自动留在这里。',
      quarantineColumnFile: '文件',
      quarantineColumnLocation: '位置',
      quarantineColumnSize: '大小',
      quarantineColumnModified: '修改时间',
      quarantinePartial: (directories) => `有 ${directories} 个目录没读到，列表可能不全。`,
      quarantineTruncated: (listed) => `只列出了前 ${listed} 份，其余未扫描。`,
      historyDryRun: '预演',
      operationClear: '清理',
      operationCompact: '压缩',
      operationInvalidate: '失效',
      backupExclude: '不纳入备份',
      backupInclude: '纳入备份',
      backupMetadataOnly: '仅备份元数据',
      toastCleared: (name, dryRun) => dryRun ? `已预演清理“${name}”` : `已清理“${name}”`,
      toastCompacted: (name, dryRun) => dryRun ? `已预演压缩“${name}”` : `已压缩“${name}”`,
      toastSkipped: (name) => `“${name}”当前没有可执行变更`,
      kindMemory: '内存',
      kindRuntimeHandle: '运行时句柄',
      kindJsonFile: 'JSON 文件',
      kindSqliteDerived: 'SQLite 派生数据',
      kindLocalStorage: '本地存储',
      kindParquetPartition: 'Parquet 分区',
      durabilitySessionOnly: '仅会话',
      durabilityPersistedDerived: '持久化派生',
      durabilityRebuildable: '可重建',
      durabilityUserDataLike: '类用户数据',
      sensitivityNone: '无',
      sensitivityContainsUserContent: '包含用户内容',
      sensitivityContainsSecretRef: '包含敏感引用'
    }
  },
  'en-US': {
    brand: {
      title: 'AI Desktop',
      subtitle: 'Platform workspace'
    },
    nav: {
      chief: CHIEF_NAME_EN,
      settings: 'Settings',
      home: 'Zodiac Hall'
    },
    agentHall: agentHallText['en-US'],
    home: {
      actions: {
        analyze: 'Analyze now',
        generate: 'Generate post'
      },
      pills: {
        live: 'ACTIVE · always moving'
      },
      legend: {
        skill: 'skill',
        file: 'file',
        eval: 'eval',
        packet: 'packet'
      },
      panels: {
        roles: 'Roles & seats',
        usage: 'Usage today',
        rolesCount: '· {count}',
        taskCount: '{count}',
        dayDshLabel: '· DSH all-day (all sessions + memory)',
        dayDshTokens: '{value} tok',
        dayDshUnavailable: 'Unavailable',
        loadEarlier: 'Load earlier records',
        rolesEmpty: 'No roles yet',
        tasksEmpty: 'No work records yet',
        tasksFixedRoleOnly: 'Only module work is listed here; actions by the Chief and the Founder are not shown as tasks.',
        openTask: 'Open details: {name} · {job} · {badge}',
        openCapability: 'Open: {name}',
        filterRole: 'Filter by role: {name}'
      },
      fixed: {
        coordinator: 'Chief Bot · dispatch',
        external: 'Outbound channels'
      },
      duty: {
        label: 'On duty',
        today: '{count} today',
        last: 'last {time}',
        failed: '{failed} failed',
        unreadable: 'Duty data unavailable'
      },
      usage: {
        title: 'Usage today —',
        metaIdle: 'No role is working now · {day}',
        metaBusy: '{count} roles working now · {day}'
      },
      status: {
        active: 'Running',
        busy: 'Busy',
        done: 'Done',
        offline: 'Disabled',
        idle: 'Standby'
      },
      terminal: {
        handoff: 'HAND OFF',
        recv: 'RECV',
        sent: 'SENT',
        kept: 'KEPT',
        channel: 'CHANNEL',
        title: 'zsh · ~/zodiac-bus · last 24 hours',
        empty: 'No activity in the last 24 hours'
      },
      placeholder: '—'
    },
    agentDock: {
      status: {
        starting: 'Xiao Daotong is starting',
        open: 'Xiao Daotong is open',
        failed: 'Xiao Daotong failed to start. Press to retry'
      }
    },
    status: {
      productLoaded: 'product loaded',
      productsLoaded: 'products loaded',
      loading: 'Loading',
      saved: 'Saved',
      failed: 'Save failed'
    },
    windowChrome: {
      controls: 'Window controls',
      minimize: 'Minimize',
      maximize: 'Maximize',
      restore: 'Restore down',
      close: 'Close',
      menu: 'Application menu'
    },
    workspace: {
      eyebrow: 'Electron shell is alive',
      title: 'Hello World',
      copy: 'The desktop foundation is running with main process, preload bridge, IPC, menu, tray, and a React workspace.',
      loadedProducts: 'Loaded Products',
      manifestDriven: 'Manifest driven',
      runtime: 'Runtime',
      preloadApi: 'Preload API',
      app: 'App',
      theme: 'Theme',
      node: 'Node',
      chrome: 'Chrome',
      tools: 'Tools',
      skills: 'Skills',
      agents: 'Agents',
      panelActions: 'Panel actions', panelTabs: 'Panel tabs', panelClose: 'Close panel', panelReopen: 'Reopen panel', panelEmbedded: 'Embed',
      panelDockRight: 'Dock right', panelDockBottom: 'Dock bottom', panelDetach: 'Detach window', panelResetSize: 'Reset size',
      panelUnsupported: 'Not available at this size', panelFallback: 'Panel', pageFallback: 'Page', panelResize: 'Resize panel', panelInspector: 'Inspector', inspectorTitle: 'Inspector',
      inspectorDraft: 'Inspector draft', inspectorSelection: 'Inspector selection', inspectorSelect: 'Select item', inspectorSelected: 'Selected',
      panelModeUnsupported: 'This panel does not support that position', panelCapabilityMissing: 'Not supported in this version', panelReturnToPage: 'Back to page',
      panelShowPanel: 'Show panel', panelCommandRejected: 'The action was rejected; the panel state is unchanged', panelCommandFailed: 'The action failed. Try again',
      panelHandoffUnsaved: 'The panel has unsaved content, so it was not closed', panelHandoffSensitive: 'The panel holds a sensitive draft, so it was not closed',
      panelHandoffUnsupported: 'Content handoff is not supported in this version, so the panel was not closed',
      windowHostUnavailableTitle: 'Workspace window unavailable', windowHostUnavailableContext: 'The host context could not be read, so window content was not loaded',
      windowHostUnavailablePanel: 'This window has no panel to host', windowHostUnavailableUnreadable: 'Could not read this window\'s panel state; the panel may still be there', windowHostUnavailableHint: 'Return to the main window and try again, or restart the app',
      windowPreparingDetail: 'Moving this panel into this window, please wait', windowPanelPlaceholder: 'Panel content is not wired up yet',
      tabStrip: 'Workspace tabs', tabClose: 'Close tab', tabOpenPage: 'Open page', tabActions: 'Tab actions', tabCloseOthers: 'Close other tabs',
      tabCloseRight: 'Close tabs to the right', tabReopen: 'Reopen last closed tab', tabReopenUnavailable: 'No recently closed tab',
      tabCloseUnavailable: 'No active tab', tabCloseOthersUnavailable: 'No other tab to close', tabCloseRightUnavailable: 'No tab to the right',
      tabPageMissing: 'Page unavailable', tabEmptyTitle: 'No page is open', tabEmptyHint: 'Open a page from the tab bar to start working',
      tabCommandRejected: 'The action was refused; the workspace layout is unchanged', tabCommandFailed: 'The action failed. Try again',
      tabCommandTimeout: 'No response came back — check whether the window docked before trying again',
      tabDetach: 'Detach to new window', tabDetachUnavailable: 'No tab can be detached right now',
      tabDetachUnsupported: 'This page cannot be detached into a new window', tabDetachAlreadyDetached: 'This tab already has its own window',
      tabDetachLimitReached: 'Too many separate windows; dock one of them back first',
      tabRejectStaleRevision: 'The layout was just changed elsewhere, so this action did not apply; it was retried on the latest layout',
      tabRejectNotOwner: 'This tab belongs to another window; act on it there',
      tabRejectInvalidRequest: 'This action is missing something it needs, so trying again will not help; reopen the window and try once more',
      tabRejectRegistrationMissing: 'This page is not registered in the current window, so it cannot be opened',
      tabRejectTransferInProgress: 'This tab is moving between windows; try again once it settles',
      tabRejectMainWindowClosing: 'The main window is closing, so this action did not run; try again after reopening',
      tabRejectUnsupported: 'This version does not support that action, and retrying will not change that',
      pageWindowRedock: 'Dock back into the main window',
      panelWindowRedock: 'Dock back into the main window',
      panelWindowRedockFailed: 'Dock back failed. Retry, or use the window close button',
      draftGateTitle: 'Unsaved draft', draftGateSensitive: 'This settings form holds a sensitive draft (API key). Save it, discard it, or cancel to stay.',
      draftGateUnsaved: 'This page has an unsaved draft. Save it, discard it, or cancel to stay.',
      draftGateSave: 'Save and leave', draftGateDiscard: 'Discard and leave', draftGateCancel: 'Cancel',
      draftGateSaveFailed: 'Saving failed: the window stayed open and the draft was kept', draftGateHint: 'The draft is never written into the workspace layout.'
    },
    settings: {
      modelService: 'Model Service',
      assistantLibrary: 'Assistant Library',
      aiRoles: 'AI Roles',
      webSearch: 'Web Search',
      storageAndCache: 'Storage and Cache',
      taskAutomation: 'Scheduled jobs',
      localMcp: 'Local MCP',
      basicSettings: 'Basic Settings',
      settingsFileUnreadable: 'Your settings file could not be read, so the app started with default settings.',
      settingsFileRetry: 'Try reading it again',
      settingsFileCopyKept: (path) => `The damaged file was kept as a copy: ${path}`,
      settingsFileCopyMissing: 'The damaged file could not be kept.',
      settingsReset: 'Reset settings',
      settingsResetConfirmTitle: 'Reset settings?',
      settingsResetConfirmBody: 'This rebuilds the settings file with defaults; the current settings cannot be recovered. The damaged file and its copy are not deleted.',
      settingsResetConfirm: 'Reset anyway',
      settingsResetCancel: 'Cancel',
      notifications: 'Notifications', channels: 'Channels', channelCreate: 'Create channel', channelRefresh: 'Refresh', channelPlanned: 'Waiting for adapter release', channelRunning: 'Running', channelDisable: 'Disable', channelRestart: 'Restart', channelCredentialConfigured: 'Saved', channelCredentialMissing: 'Not entered yet', channelCredentialUnavailable: 'Could not read', channelSaveCredential: 'Save credential', channelNoInstances: 'No channel instances', channelStaleNotice: 'Could not refresh — these channels are from the last read', channelDetailsStaleNotice: 'Could not refresh the details — showing the last read', channelName: 'Name', channelAgentId: 'Agent ID', channelCredential: 'Bot Token', channelCredentialField: { bot_token: 'Bot Token', app_token: 'App Token', app_id: 'App ID', client_secret: 'Client Secret', app_secret: 'App Secret' }, channelCredentialFieldRequired: '{field} is required', channelTokenInfoAria: 'How to fill in the bot token', channelAllowedChatsInfoAria: 'How the allowed conversations work', channelAppCredential: 'App Token', channelLarkAppId: 'Lark App ID', channelLarkAppSecret: 'Lark App Secret', channelQqAppId: 'QQ App ID', channelQqClientSecret: 'QQ Client Secret', channelDiscordBotToken: 'Discord Bot Token', channelWechatEnrollment: 'WeChat QR enrollment (protocol pending)', channelDelete: 'Delete', channelUpdate: 'Save changes', channelEnable: 'Request enable', channelEnableBlocked: 'Adapter support evidence is pending', channelAdapterUnavailable: 'Adapter is not implemented yet; credentials are disabled', channelDeleteConfirm: 'Deleting the channel disconnects it and clears local credential references. Continue?', channelCancel: 'Cancel', channelRuntimeLifecycle: 'Runtime', channelRuntimeMissing: 'not running', channelNotRunning: 'Not running', channelOperationFailed: 'The operation failed. Please retry.', channelCatalogStatus: { planned: 'Planned', blocked: 'Not available yet', supported: 'Available' }, channelCatalogReason: { supported: 'Can be added', planned: 'Not released yet', blockedImplemented: 'Cannot be enabled in this version yet', blockedUnimplemented: 'Not supported in this version yet' }, channelConversationKind: { direct: 'Direct', group: 'Group', channel: 'Broadcast channel' }, channelState: { 'credential-missing': 'Credential not entered yet', 'configuration-ready': 'Not enabled', disabled: 'Disabled', deleting: 'Deleting', 'runtime-ready': 'Enabled' },
      channelAdd: 'Add',
      channelPlatformPurpose: {
        telegram: 'Receive and reply through a Telegram bot using long polling.',
        feishu: 'Receive and reply through a Lark bot.',
        qq: 'Receive and reply through a QQ bot.',
        wechat: 'Not available in this version: WeChat has no external protocol we can integrate with.',
        discord: 'Receive and reply through a Discord bot.',
        slack: 'Receive and reply through a Slack bot.'
      },
      channelUnsupportedPane: 'This version cannot connect it yet — start with Telegram.',
      channelNeedsEvidence: 'This platform has no real-device acceptance record yet; that does not block you — the app checks the connection when you enable it.',
      channelEnableSelfCheckHint: 'Enabling checks the connection once with the stored credential, then turns on.',
      channelFailureReason: Object.freeze({
      'adapter-not-supported': 'this platform is not connected yet, so it cannot be enabled in this version',
        'channel-adapter-unverified': 'this platform is implemented, but this version has no on-the-spot self-check yet, so it cannot be enabled from here',
      'adapter-runtime-start-failed': 'the connection did not come up; retry, and check the logs if it keeps failing',
      'channel-agent-missing': 'the assistant this channel was bound to is gone; refresh and pick another',
      'channel-credential-invalid': 'this platform does not accept that credential; check it and enter it again',
      'channel-credential-missing': 'no token is stored yet; add one in Edit and enable again',
      'channel-credential-mutation-incomplete': 'the last replacement did not finish; open Edit and save once more to continue',
      'channel-credential-mutation-unattributed': 'the last replacement was not attributed; save once more to clean it up',
      'channel-credential-recovery-exhausted': 'this credential kept failing to recover; enter a new one',
      'channel-credential-unavailable': 'a token was stored, but it cannot be read any more — saving again replaces it',
      'channel-delete-pending': 'this channel is being deleted; wait for that to finish',
      'channel-management-metadata-failed': 'this channel state was not stored; retry',
      'channel-management-recovery-pending': 'the last replacement is still finishing; try again in a moment',
      'channel-not-found': 'this channel is gone now; refresh the list',
      'channel-policy-invalid': 'the access policy is not valid; check it and save again',
      'channel-runtime-generation-stale': 'the channel state changed just now, so this did not take effect; try again',
      'channel-runtime-owner-conflict': 'another change is holding this channel right now; wait a second and retry',
      'channel-runtime-owner-lost': 'another action took the run permit while enabling; try again',
      'channel-runtime-owner-missing': 'this enable no longer holds a runtime permit; try again',
      'channel-smoke-failed': 'the check did not pass',
      'conversation-session-missing': 'this conversation has no session yet; send it one message first',
      'session-selection-unavailable': 'the session list cannot be opened right now; try again shortly',
      'telegram-conflict': 'another program is using the same bot; stop that one first',
      'lark-connect-failed': 'the credentials are fine, but the long connection was not established — check the proxy and whether the Lark gateway is reachable',
        'lark-tenant-domain-unresolved': 'could not tell whether this app belongs to Feishu China or Lark International — check the App ID and App Secret, and whether the network or proxy can reach it',
      'lark-network-unavailable': 'the network or proxy cannot be reached; check the connection and retry',
      'lark-provider-rejected': 'Lark rejected the app credentials; check the app id and app secret',
      'lark-proxy-unresolved': 'could not decide which proxy to use, so no connection was made — check the app network settings',
      'lark-rate-limited': 'too many requests right now; wait a moment and retry',
      'qq-network-unavailable': 'the network or proxy cannot be reached; check the connection and retry',
      'qq-provider-rejected': 'QQ rejected the app credentials; check the app id and secret, and make sure the bot may read group and channel messages',
      'qq-rate-limited': 'too many requests right now; wait a moment and retry',
      'discord-auth-rejected': 'Discord rejected this bot token (401: wrong or revoked); generate a new one in the developer portal and enter it',
      'discord-credential-missing': 'no bot token is saved yet; add one under Edit and enable again',
      'discord-credential-rejected': 'Discord rejected this bot token (wrong or revoked); generate a new one in the developer portal and enter it',
      'discord-gateway-endpoint-blocked': 'Discord blocked the gateway-address request (403); this is not a token problem (the same token works elsewhere). Try another network or proxy, and send us this message if it keeps happening',
      'discord-intents-disallowed': 'Discord does not allow reading message content: open the developer portal, go to your app → Bot, enable Message Content Intent, save, then enable again',
      'discord-network-unavailable': 'the network or proxy cannot be reached; check the connection and retry',
      'discord-provider-rejected': 'Discord rejected the request (invalid bot token or missing permission); check the token and retry',
      'discord-rate-limited': 'too many requests right now; wait a moment and retry',
      'slack-network-unavailable': 'the network or proxy cannot be reached; check the connection and retry',
      'slack-provider-rejected': 'Slack rejected the token: check the bot and app tokens, and make sure Socket Mode is on for the app',
      'slack-rate-limited': 'too many requests right now; wait a moment and retry',
      'telegram-credential-missing': 'no token is stored yet; add one in Edit',
      'telegram-network-unavailable': 'the network or proxy cannot be reached; check the connection and retry',
      'telegram-provider-rejected': 'Telegram rejected the token; enter a new one',
      'telegram-proxy-unavailable': 'the proxy could not be reached (off or wrong port); check the proxy settings and retry',
      'telegram-rate-limited': 'too many requests right now; wait a moment and retry',
      'telegram-runtime-start-failed': 'the connection did not start; check the runtime log and try again',
      }),
      channelFailureReasonUnknown: 'that did not pass; try again',
      channelOperationFailedUnknown: 'that did not go through, and the reason is unclear; try again',
      channelLogs: 'Logs',
      channelEdit: 'Edit',
      channelTokenMask: '********',
      channelTokenNone: 'no token yet',
      channelTokenCurrentNone: 'this channel has no token stored yet',
      channelTokenEnterHint: 'this channel has no token yet: enter one and save; leaving it empty stores nothing.',
      channelTokenVisibility: 'Show or hide the token you are typing',
      channelTokenUnavailable: 'a token was stored, but it cannot be read any more — saving again replaces it',
      channelTokenUnavailableHint: 'the stored token cannot be read; enter a new one and save to replace it.',
      channelTokenVisibleHint: 'Shown on this machine only; turn the eye off and it is dots again.',
      channelLogsEmpty: 'This channel has no records yet',
      channelEnableSwitch: 'Enable this channel',
      channelAutoDisabledNotice: 'This channel was switched off automatically by the "only one at a time" rule',
      channelAutoDisabledEnable: 'Enable',
      channelAutoDisabledInfo: 'Only one channel may receive pushes at a time. The rule switched this one off; turning it back on is your call, because the channel that is receiving now will give way.',
      channelAutoDisabledInfoAria: 'About this notice',
      channelAutoDisabledEnableFailed: 'Could not enable it: {reason}',
      channelAutoDisabledReasonCode: 'Reason code',
      channelTestSend: 'Send test message',
      channelOpenConversation: "Open this channel's conversations",
      channelOpenConversationFailed: 'This conversation has no session yet, or the session list is unavailable right now.',
      channelConversationUnreadable: "Couldn't read the conversation list — click to try again",
      channelConversationUnreadableAgain: "Still can't read the conversation list — try again later",
      channelConversationRetry: 'Try again',
      channelTestMessageBody: 'A test message from MacroBay: if it arrives, this channel can reach your phone.',
      channelTestAccepted: 'Sent to {target}',
      channelTestUnconfirmed: 'Sent to {target}, no receipt yet',
      channelTestNotReady: 'This channel is not running; enable it first',
      channelTestNoTarget: 'Send this bot a message from your phone first; that conversation is then remembered automatically',
      channelTestAmbiguousTarget: 'Bound to more than one conversation, so nothing was sent',
      channelTestRejected: 'The channel rejected it; see the log',
      channelFieldAllowedChats: 'Which conversations may message the bot',
      channelTokenReadOnly: 'The existing token is never shown or copied; leave empty to keep it.',
      channelTokenReplaceHint: 'Leave empty to keep the current token; typing a new one replaces it',
      channelTokenCurrent: 'Currently stored: {mask}',
      channelTokenRevision: 'saved {count} times',
      channelCredentialRequired: 'this channel has no token yet; enter one',
      channelCredentialSaveFailed: 'the token was not saved; retry',
      channelCredentialUnverified: 'not confirmed as stored; reopen this dialog to check',
      channelCreatedWithoutCredential: 'the channel was created, but the token was not saved — enter it again in Edit',
      channelAllowedChatsHint: 'One per line, or separated by commas; leaving it empty allows every conversation.',
      channelAllowedChatsRisk: 'Empty means every conversation is allowed — anyone can use this bot.',
      channelAllowedChatsAll: 'Everyone is allowed right now: anyone can use this bot.',
      channelAllowedChatsPolicies: 'This channel already has an explicit allow list, so an empty box does not open it up.',
      channelAllowedChatsUnknown: 'Cannot tell whether this channel already has an allow list, so what an empty box does is unknown.',
      settingsNavGroupModels: 'Models and assistants',
      settingsNavGroupSystem: 'System and data',
      settingsNavGroupNotify: 'Notifications and channels',
      settingsNavGroupOther: 'Other',
      channelLogsTitle: '{name} — Logs',
      channelLogsCopy: 'Copy', channelLogsCopied: 'Copied',
      channelLogsRetry: 'Retry',
      channelLogsEmptyTitle: 'This channel has no records yet.',
      channelLogsEmptyHint: 'Enabling, changes and failed sends are recorded here.',
      channelLogsReadFailed: 'The log could not be read.',
      channelLogsReadFailedHint: 'Existing records are not lost; this read just failed.',
      channelLogsFooter: 'Records when the connection starts and stops, the errors that interrupt it, and the last failed send; every poll is not recorded.',
      channelLogsFooterInfo: 'Log scope explanation',
      channelLogsTimeZone: 'All times are in {zone}',
      channelLogsUnknownCode: 'No further explanation',
      channelLogOperationPrefix: 'Operation: ',
      channelLogEnableFailedPrefix: 'enabling failed — ',
      channelLogRuntimePrefix: 'Runtime error: ',
      channelLogLifecyclePrefix: 'Runtime: ',
      channelLogDeliveryPrefix: 'Send failed: ',
      channelLogUncertainPrefix: 'Uncertain: ',
      channelLogByRulePrefix: 'Not sent (held by a rule): ',
      channelLogActionText: Object.freeze({
        actionCreate: 'created this channel',
        actionUpdate: 'changed the channel settings',
        actionProvision: 'stored the credential',
        actionRotate: 'replaced the credential',
        actionDisable: 'turned sending off',
        actionRequestEnable: 'turned sending on',
        actionRestart: 'restarted the runtime',
        actionTargetSet: 'changed the conversation that receives messages',
        actionPolicyCreate: 'added an allowed conversation',
        actionPolicyDelete: 'removed an allowed conversation',
        actionDelete: 'deleted this channel'
      }),
      channelLogRuntimeText: Object.freeze({
        runtimePolicyDenied: 'this conversation is not on the allow list, so the message was not handled',
        runtimeMentionRequired: 'the bot was not mentioned, so the message was ignored as designed',
        runtimeContentRejected: 'this message type is not supported and was skipped',
        runtimeReceiptWithoutWorkItem: 'a message arrived but its work item was missing',
        runtimeStaleGeneration: 'an older runtime generation was rejected',
        runtimeAgentMissing: 'the bound agent is gone, so messages are not handled',
        runtimeWorkCapacityExhausted: 'too many messages are waiting, so receiving paused',
        runtimeLifecycleFenced: 'the runtime generation changed, so this handling was dropped',
        runtimeInboundFailed: 'an incoming message could not be handled',
        runtimeConversationSwitched: "this conversation now uses the new assistant's session"
      }),
      channelLogLifecycleText: Object.freeze({
        runtimeStarted: 'connection started',
        runtimeStopped: 'push stopped (you turned it off, or the app is quitting)'
      }),
      channelLogTelegramFailureText: Object.freeze({
        telegramPollRetrying: 'temporarily unreachable, retrying automatically; nothing to do',
        telegramPollRecovered: 'receiving is working again',
        telegramPollAbandoned: 'automatic reconnect gave up after repeated failures; check the network or proxy, then re-enable this channel',
        telegramConflict: 'another program is using the same bot, so receiving was interrupted',
        telegramProviderRejected: 'the platform rejected the bot credential; enter the token again',
        telegramNetworkUnavailable: 'the network cannot be reached, so receiving stopped',
        telegramProxyUnavailable: 'the proxy hop could not be reached, so receiving stopped',
        telegramRuntimeStartFailed: 'the connection failed to start, so nothing is being received',
        channelRuntimeOwnerMissing: 'this enable attempt no longer holds a runtime permit; try again',
        channelRuntimeGenerationStale: 'the channel state just changed, so this attempt did not take effect; try again',
        channelRuntimeOwnerLost: 'another action took the runtime permit during the enable; try again',
        telegramRuntimeEvidenceMissing: 'no real-device verification record, so it did not start',
        telegramRateLimited: 'too many requests; the platform is rate limiting, retrying shortly',
        telegramPollFailed: 'this fetch failed; it will retry shortly',
        telegramUpdateInvalid: 'an incoming update could not be understood and was skipped'
      }),
      channelLogDeliveryText: Object.freeze({
        'delivery-provider-rejected': 'the platform rejected this message (the conversation may not exist)',
        'delivery-target-invalid': 'the target conversation ID is not valid, so nothing was sent',
        'delivery-rate-limited': 'the platform rate-limited this send; it retries shortly — nothing to do',
        'delivery-host-unavailable': 'the channel host is not running, so nothing was sent — restart the app or re-enable the channel',
        'channel-delivery-unavailable': 'the channel is temporarily unavailable, so nothing was sent',
        'delivery-target-disabled': 'the receiving target is disabled, so nothing was sent — re-enable it in channel settings',
        'delivery-no-target-bound': 'no conversation receives messages yet, so nothing was sent — bind one in channel settings',
        'delivery-not-authorized': 'no permission to send to that conversation, so nothing was sent',
        'delivery-permission-denied': 'no permission to send to that conversation, so nothing was sent',
        'channel-delivery-failed': 'this one was not sent, and no specific reason was recorded',
        'delivery-send-lease-expired': 'the send went quiet and is treated as unconfirmed',
        'delivery-lifecycle-fenced': 'the runtime generation changed, so this send was dropped — nothing to do',
        'channel-rejected': 'the channel rejected this message',
        unknownAfterSend: 'handed to the channel, but no receipt came back'
      })
    },
    taskAutomation: {
      title: 'Scheduled jobs', subtitle: 'Read-only list of platform and product jobs.', refresh: 'Refresh', retry: 'Retry', emptyValue: '—',
      deliveryHealth: 'Delivery health', healthUpdated: (time) => `Updated ${time}`,
      healthEmpty: 'Success, failure and skipped counts appear here once a task runs.',
      scheduledTaskDelivery: 'Scheduled task delivery',
      resourceJobRuns: 'Latest product job runs',
      resourceJobRunsEmpty: 'No registered product jobs.',
      healthScopeNote: 'Delivery = a scheduled task delivering a message to a channel or notification; runs = the latest execution of a product job. The two are counted separately.',
      myTasks: 'My scheduled tasks',
      columns: { name: 'Name', status: 'Status', schedule: 'Schedule', nextRun: 'Next run', lastResult: 'Last result', actions: 'Actions', source: 'Source', registration: 'Registration', lastRun: 'Last run' },
      all: 'All', searchTasks: 'Search job name', tasksLoading: 'Loading scheduled tasks…', tasksLoadFailed: 'Failed to load scheduled tasks.', loadMore: 'Load more',
      filterEmpty: 'No jobs match these filters.', clearFilters: 'Clear filters',
      emptyTasksBody: 'Ask the assistant something like “summarize the market every day at 9am” and it will appear here. You can pause it or check its delivery health at any time.',
      status: { active: 'Active', paused: 'Paused', completed: 'Completed' },
      outcome: { success: 'Succeeded', failed: 'Failed', skipped: 'Skipped', never: 'Never' },
      runUnreadable: 'Temporarily unreadable',
      details: 'Details', collapse: 'Collapse', taskDeliveryHealth: 'Delivery health for this task', recentChanges: 'Recent changes', noChanges: 'No changes yet.',
      delivered: 'Delivered', failed: 'Failed', pending: 'Pending', skipped: 'Skipped', unknown: 'Unknown',
      deliverySkipReason: {
        'delivery-no-target-bound': 'This task has no channel bound yet — bind one under Channels to start delivering',
        'delivery-target-disabled': 'The bound channel is disabled — re-enable it to deliver again',
        'delivery-empty-output': 'This run produced nothing to deliver',
        'delivery-not-authorized': 'The delivery identity check failed, so it was skipped as a safety measure',
        'delivery-retry-not-permitted': 'This delivery is not eligible for a retry',
        'delivery-owner-invalid': 'Another run owns this delivery, so it was skipped'
      },
      deliverySkipReasonUnrecorded: (count) => `${count} skipped ${count === 1 ? 'delivery has' : 'deliveries have'} no recorded reason (a defect, logged as an anomaly)`,
      auditAccepted: 'Applied', auditRejected: 'Not applied',
      auditAction: { create: 'Created', update: 'Updated', pause: 'Paused', resume: 'Resumed', delete: 'Deleted', 'run-now': 'Run now', 'cancel-run': 'Cancelled run', 'runtime-transition': 'Runtime transition', 'channel-delete-cleanup': 'Channel cleanup' },
      resourceJobs: 'Platform & product jobs', resourceLoading: 'Loading platform jobs…', resourceLoadFailed: 'Failed to load platform jobs.',
      resourceBridgeMissing: 'The app process is missing this interface; restart the app and retry.', resourceLoadTimeout: 'Timed out reading platform jobs. Please retry.',
      resourceEmptyBody: 'Once a product enables its automatic collection capability, its schedule, registration state, next run, and last result appear here. Not registered does not mean broken; it usually means the capability is disabled.',
      resourceNote: '“Not registered” means the product has not registered its schedule with the platform; it usually means the capability is disabled. This page is read-only — enable or disable it in the owning product.',
      allSources: 'All sources', allStatuses: 'All statuses', platform: 'Platform', product: 'Product', registered: 'Registered', notRegistered: 'Not registered',
      resourceCount: (total, filtered) => `${filtered} of ${total} jobs`,
      resourceCountWithPage: (total, filtered, page, pages) => `${filtered} of ${total} jobs · page ${page}/${pages}`,
      resourcePageSize: 'Rows per page', resourcePrevPage: 'Previous', resourceNextPage: 'Next',
      resourcePageIndicator: (page, pages) => `Page ${page} of ${pages}`,
      schedule: {
        everySeconds: (count) => `Every ${count} s`,
        everyMinutes: (count) => `Every ${count} min`,
        everyHours: (count) => `Every ${count} h`,
        cron: (expression) => `Cron ${expression}`,
        onceAt: (time) => `Once at ${time}`,
        manual: 'Manual',
        startup: 'At startup',
        event: (topic) => `Event · ${topic}`
      },
      policy: 'Execution policy', balanced: 'Balanced', conservative: 'Conservative',
      policyCurrent: 'Current policy', policyExplanation: 'Affects automation bandwidth: concurrency limit, minimum interval, run timeout.',
      policyConcurrencyLimit: 'Concurrency limit', policyConcurrencyValue: (count) => `${count} concurrent tasks`,
      policyMinInterval: 'Minimum interval', policyTimeout: 'Run timeout', policyTimeoutValue: (minutes) => `${minutes} min`,
      policyLoading: 'Loading policy…', policyLoadFailed: 'Failed to load policy',
      policyEmptyNote: 'There are no automatic tasks yet; the policy applies once a task starts running.'
    },
    assistants: {
      title: 'Assistants',
      assistants: 'Assistants',
      topics: 'Topics',
      addAssistant: 'Add assistant',
      newTopic: 'New topic',
      noAssistant: 'No assistant selected',
      noTopics: 'No topics yet',
      topicRequiredHint: 'Pick a topic above first',
      defaultAssistant: 'Platform default assistant',
      selectTopic: 'Select a topic to start chatting',
      emptyChat: 'Send the first message to begin',
      startConversation: 'Type a message to start a new topic',
      inputPlaceholder: 'Type a message. Enter to send, Shift+Enter for newline',
      send: 'Send',
      stop: 'Stop',
      streaming: 'Generating',
      imageGenerate: 'Generate image',
      imageGenerateTooltipDisabled: 'No image generation endpoint configured',
      imageEndpointMissingHint: 'Configure an image endpoint in Model service first',
      imagePromptPlaceholder: 'Describe the image to generate…',
      imageSize: 'Size',
      imageCount: 'Count',
      imageGenerateAction: 'Generate',
      imageGenerating: 'Generating image…',
      imageDownload: 'Download',
      imagePreview: 'Preview image',
      imageSendToChannel: 'Send to channel',
      imageSending: 'Sending to {channel}',
      imageSent: 'Sent to {channel}',
      imageSentBare: 'Sent to {channel} (image only)',
      imageSendBare: 'Send image only',
      imageSendCaptionTooLong: 'The description is longer than 1024 characters, so nothing was sent; you can send the image only',
      imageSendTooLarge: 'The image is too large and was not sent',
      imageSendUnsupported: 'This format cannot be sent (for example WebP); nothing was sent',
      imageSendHostUnavailable: 'The channel is not connected; nothing was sent',
      imageSendUnconfirmed: 'Sent, but no receipt came back',
      imageSendFailed: 'Not sent',
      imagePromptRequired: 'Enter a prompt for the image',
      imageFailureInvalidCount: 'Count must be between 1 and 4',
      imageFailureInvalidSize: 'Size must be 256x256, 512x512 or 1024x1024',
      imageFailureTooLarge: 'The generated image exceeds the 2 MB limit',
      imageFailureNoEndpoint: 'No image generation endpoint configured',
      imageFailureInvalidRequest: 'The image generation request is invalid',
      imageFailureModelNotFound: 'The image model is not available',
      imageFailureInvalidResponse: 'The image service returned an unrecognized response',
      imageEdit: 'Edit image',
      imageEditTooltipDisabled: 'No image edit endpoint configured',
      imageEditPromptPlaceholder: 'Describe how to change this image…',
      imageEditAction: 'Apply edit',
      imageEditSourceTitle: 'Source image',
      imageEditSourceSession: 'Pick one of this topic’s images',
      imageEditSourceUpload: 'Upload image',
      imageEditSourceRequired: 'Choose or upload a source image',
      imageEditGenerating: 'Editing image…',
      imageFailureSourceTooLarge: 'The source image exceeds the 4 MB limit',
      imageFailureSourceTypeUnsupported: 'Only PNG, JPEG, or WebP source images are supported',
      imageFailureSourceMissing: 'The source image is no longer available; pick another one',
      imageFailureTopicMissing: 'Create or select a topic first',
      pendingMessage: 'Waiting for reply',
      generationStopped: 'Generation stopped',
      modelNotReady: 'Enable Model Service and configure an API key in Settings first',
      hideTopics: 'Hide sidebar',
      showTopics: 'Show sidebar',
      deleteMessage: 'Delete message',
      copyMessage: 'Copy message',
      editMessage: 'Edit message',
      regenerate: 'Regenerate',
      resendEdited: 'Send edited',
      deleteConversation: 'Delete conversation',
      deleteConversationConfirm: (name) => `Delete conversation "${name}" and all its messages?`,
      moreConversationActions: 'More conversation actions',
      conversationOperationFailed: 'The conversation action could not be completed. Try again.',
      modelRetired: 'This model has been retired. Switch to another model.',
      modelNotActivated: 'This model is not activated. Enable it in the provider console.',
      modelNotFound: 'This model no longer exists. Switch to another model.',
      cancel: 'Cancel',
      previousSibling: 'Previous branch',
      nextSibling: 'Next branch',
      siblingIndex: '{current} / {total}',
      searchTopic: 'Search topic messages',
      searchResults: 'Search results',
      assistantSettings: 'Assistant settings',
      saveSettings: 'Save settings',
      assistantName: 'Assistant name',
      assistantPrompt: 'System prompt',
      modelSwitchHint: 'Switch the model from the picker at the top of the assistant page.',
      modelSwitchHintInfo: 'Model switch explanation',
      enableTemperature: 'Enable temperature',
      temperature: 'Temperature',
      streamOutput: 'Stream output',
      mcpMode: 'MCP mode',
      mcpDisabled: 'Disabled',
      mcpAuto: 'Auto',
      mcpManual: 'Manual',
      mcpModeUnavailableHint:
        'Assistant-side MCP execution is not connected yet, so this setting has no effect. Use an agent when you need MCP.',
      enableWebSearch: 'Enable web search',
      webSearchHint: 'Allow this assistant to use current web search and web page fetch tools.',
      webSearchHintInfo: 'Web search explanation',
      comingSoon: 'Coming soon',
      mentionedModels: 'Mentioned models',
      mentionedModelsMissingHint: 'Select a model first',
      webSearchCardTitle: 'Web Search',
      webFetchCardTitle: 'Page fetch',
      webSearchSources: 'Sources',
      webSearchRunning: 'Searching',
      webSearchFailed: 'Search failed',
      openSource: 'Open source',
      newAssistantName: (count) => `Assistant ${count}`,
      clearMentionedModels: 'Clear selection',
      mentionedModelSelection: (count) => `${count} model${count === 1 ? '' : 's'} selected`,
      inputbarTools: {
        attachment: 'Attachment',
        'new-topic': 'New topic',
        'clear-topic': 'Clear topic',
        'quick-panel': 'Quick panel',
        'mcp-tools': 'MCP tools',
        'web-search': 'Web search',
        'context-source': 'Context source'
      },
      library: {
        title: 'Assistant Library',
        searchPlaceholder: 'Search assistants, prompts, or tags',
        importExternal: 'Import From External',
        manageAssistants: 'Manage Assistants',
        createAssistant: 'Create Assistant',
        install: 'Install',
        installed: 'Installed',
        updateAvailable: 'Update available',
        sourcePlatform: 'Platform',
        sourceProduct: (name) => `Product: ${name}`,
        productGroupsTitle: 'Product assistants',
        productGroupFallback: 'This product',
        detailPromptTitle: 'Prompt',
        addToAssistant: 'Add to Assistants',
        emptyTitle: 'No matching assistants',
        emptyDescription: 'Try another category or keyword.',
        importTitle: 'Import Assistants',
        importJson: 'JSON content',
        importJsonPlaceholder: 'Paste assistant JSON',
        importFile: 'Choose file',
        importClipboard: 'Read clipboard',
        importUrlDisabled: 'URL import needs a proxy-aware main-process path and is disabled in this version.',
        importSubmit: 'Import',
        importSuccess: (count) => `${count} assistant${count === 1 ? '' : 's'} imported`,
        importFailed: 'Import failed. Check the JSON format.',
        createTitle: 'Create Assistant',
        icon: 'Icon',
        name: 'Name',
        namePlaceholder: 'Enter assistant name',
        prompt: 'Prompt',
        promptPlaceholder: 'Enter system prompt',
        promptGenerate: 'Prompt generation will be added later',
        promptGenerateComingSoon: 'Prompt generation is not available yet',
        tokenCount: (count) => `~${count} tokens`,
        knowledgeBase: 'Knowledge base',
        knowledgeBaseDisabled: 'Knowledge base support will connect through a later platform capability.',
        cancel: 'Cancel',
        create: 'Create',
        required: 'Name and prompt are required',
        created: 'Assistant created',
        installedMessage: 'Template installed as an editable assistant',
        groups: {
          mine: 'Mine',
          featured: 'Featured',
          career: 'Career',
          business: 'Business',
          tools: 'Tools',
          language: 'Language',
          office: 'Office',
          general: 'General',
          writing: 'Writing',
          programming: 'Programming',
          emotional: 'Emotional',
          education: 'Education',
          creative: 'Creative',
          academic: 'Academic',
          design: 'Design',
          art: 'Art',
          entertainment: 'Entertainment',
          life: 'Life',
          medical: 'Medical',
          game: 'Game',
          translation: 'Translation'
        }
      }
    },
    models: {
      providerList: 'Providers',
      providerFallback: 'Provider',
      providersStaleNotice: 'Could not refresh — these providers are from the last read',
      providerDetail: 'Provider Settings',
      addProvider: 'Add Provider',
      searchProvider: 'Search providers',
      searchProviderPlaceholder: 'Search model platforms…',
      addProviderAction: 'Add',
      addProviderName: 'Provider name',
      addProviderNamePlaceholder: 'e.g. OpenAI',
      addProviderKey: 'API Key',
      addProviderKeyPlaceholder: 'Enter API key',
      addProviderOpenAiBase: 'OpenAI Base URL',
      addProviderAnthropicBase: 'Anthropic Base URL',
      addProviderBasePlaceholder: 'https://example.com',
      addProviderPreset: 'Create from preset (optional)',
      addProviderPresetPlaceholder: 'Pick a preset to fill the fields',
      addProviderDuplicate: (name) => `A provider named "${name}" already exists`,
      addProviderInvalidBase: 'Enter a valid base URL',
      providerContextOpen: 'Open',
      providerContextEnable: 'Enable',
      providerContextDisable: 'Disable',
      providerContextDelete: 'Delete',
      providerContextSystem: 'System',
      removeProviderConfirm: (name) => `Delete "${name}"? This cannot be undone and will also remove its API key and model list.`,
      systemProviderCannotDelete: 'System providers cannot be deleted',
      noMatchedProviders: 'No matching providers',
      noMatchedModels: 'No matching models',
      systemProvider: 'System',
      customProvider: 'Custom',
      systemProviderHint: 'System providers stay in the preset list',
      noProviders: 'No model providers yet',
      apiKey: 'API Key',
      apiKeyPlaceholder: 'Paste API key (required)',
      savedApiKeyPlaceholder: 'API Key saved. Enter a new key to replace it',
      savedApiKeyMaskHint: 'Click the field to replace it; use the eye to view the saved key (auto-hides after 30 seconds).',
      revealApiKeyFailed: 'Failed to read the saved key. Try again.',
      getApiKey: 'Get key',
      modelCatalog: 'Models',
      multipleApiKeysHint: 'Separate multiple keys with commas',
      showApiKey: 'Show key',
      hideApiKey: 'Hide key',
      enabled: 'Enabled',
      providerEnabled: 'Enabled',
      providerDisabled: 'Disabled',
      providerCategories: {
        relay: 'Relays & Aggregators',
        domestic: 'Chinese Sites',
        international: 'International Sites',
        local: 'Local & Self-hosted',
        gateway: 'Self-hosted Gateways'
      },
      collapseProviderGroup: 'Collapse group',
      expandProviderGroup: 'Expand group',
      enabledProviders: 'Enabled',
      recommendedProviders: 'Recommended',
      reachabilityDirect: 'Direct in China',
      reachabilityProxy: 'Requires proxy',
      mainlandProxyNotice: 'Mainland China users need a proxy to access this service.',
      apiEndpoint: 'API Endpoint',
      agentRuntimeCompatibility: 'Agent compatibility',
      saveProvider: 'Save',
      removeProvider: 'Delete',
      testConnection: 'Check',
      enableSwitchTitle: 'Enable / disable (applies immediately)',
      providerConsole: 'Provider console',
      providerMetaLine: (host, category) => `${host} · ${category}`,
      providerMoreActions: 'More actions',
      advancedSettings: 'Advanced settings',
      getApiKeyHere: 'Get your key here',
      // 极端兜底文案（没有专门 key 页的家，例如本地运行时）：与 `getApiKeyHere` 成对出现。
      getKeyFromConsole: 'Open the console to get a key',
      anthropicEndpoint: 'Anthropic API base URL',
      openAiEndpoint: 'API base URL (OpenAI compatible)',
      anthropicPreviewLabel: 'Anthropic preview: ',
      chatPreviewLabel: 'Preview: ',
      endpointOverride: 'Override',
      endpointOverrideRisk: 'Must match the provider protocol, otherwise requests fail with 401/404',
      endpointNotSet: 'Not set',
      fetchModelList: 'Fetch model list',
      clearModels: 'Clear models',
      clearModelsConfirmTitle: 'Clear all models',
      clearModelsConfirmBody: (count) =>
        `This deletes ${count} model(s), including preset models. Presets will not add them back; use "Fetch model list" to sync again.`,
      inUseModelRetired: (model) => `The model you are using (${model}) has been retired. Switch to another model.`,
      modelNameListSeparator: ', ',
      inUseModelRetiredCheckedAt: (days) =>
        days <= 0 ? 'confirmed today' : `confirmed ${days} day${days === 1 ? '' : 's'} ago`,
      inUseModelRetiredStale: (model, days) =>
        `Last checked ${days} days ago: ${model} was unavailable. Re-check before switching.`,
      changeModel: 'Change model',
      modelSearch: 'Search models',
      modelFilterAll: 'All',
      modelFilterMessages: 'Agent-capable',
      modelFilterUnknownHint: 'Unverified models are hidden from this list',
      detectionStatusLabel: (status) => ({
        testing: 'Testing…', ok: 'OK', failed: 'Failed', skipped: 'Skipped', cancelled: 'Stopped'
      })[status],
      detectionFailedWithReason: (reason) => `Failed: ${reason}`,
      detectionSkippedWithReason: (reason) => `Skipped: ${reason}`,
      detectionProtocolFailedTitle: (protocols) => `Provider-declared but failed this run: ${protocols}`,
      modelProtocolChipTitle: (protocol, source) => `${protocol} · ${source}`,
      modelProtocolChipThisRunFailed: (protocol, reason, source) =>
        `${protocol} · failed in this run: ${reason} (${source}; a failure does not revoke existing evidence)`,
      modelProtocolSourceDeclared: 'Provider declared',
      modelProtocolSourceEndpoint: 'Inferred from the default endpoint',
      modelProtocolSourceProbe: 'Passed by detection',
      detectionProtocolCount: (passed, total) => `Protocols ${passed}/${total}`,
      detectionProtocolReusedBadge: 'reused connectivity',
      detectModels: 'Detect models',
      detectModelsCount: (count) => `Will check ${count} model${count === 1 ? '' : 's'}`,
      detectModelsWarning:
        'Sends real requests and may cost a little; image, video, speech, and transcription models are skipped.',
      detectSessionOnly: 'Results stay in this session and are not saved.',
      detectModeConnectivity: 'Connectivity',
      detectModeConnectivityHint: 'One minimal request per model, in its own protocol',
      detectModeConnectivityScope: 'Covers all text models',
      detectModeProtocol: 'Protocol support',
      detectModeProtocolHint: 'Only endpoints that already have an address',
      detectModeProtocolScope: 'Chat models only',
      detectProtocolSingleChannel: 'Only one protocol is testable for this provider',
      detectProtocolSummaryPassed: (models) => `Protocol support: ${models} model${models === 1 ? '' : 's'} checked, all passed`,
      detectProtocolSummaryFailed: (models, failed) =>
        `Protocol support: ${models} model${models === 1 ? '' : 's'} checked, ${failed} failed`,
      detectModeRequired: 'Select at least one check',
      detectProgressTitle: 'Progress',
      detectProgress: (done, total) => `Completed ${done}/${total}`,
      detectStartRunning: (done, total) => `Detecting ${done}/${total}`,
      detectStart: 'Start',
      detectStop: 'Stop',
      detectStopped: 'Stopped',
      detectClose: 'Close',
      modelAvailabilityOk: 'Available',
      modelAvailabilityFailed: 'Unavailable',
      modelAvailabilityStale: 'Not checked',
      modelAvailabilityStaleHint: 'Configuration changed; waiting for the automatic check',
      modelAvailabilityNeverChecked: 'Not checked yet',
      modelAvailabilityFailedWithReason: (reason) => `Unavailable · ${reason}`,
      modelAvailabilityCheckedAt: (status, checkedAt) => `${status} · last checked ${checkedAt}`,
      detectionRunSummary: (ok, failed, skipped) =>
        `Check finished: ${ok} passed · ${failed} failed · ${skipped} skipped`,
      providerNames: {
        silicon: 'SiliconFlow',
        tokenrhythm: 'TokenRhythm',
        zhipu: 'Zhipu AI',
        moonshot: 'Moonshot Kimi',
        dashscope: 'Alibaba Bailian',
        doubao: 'Doubao (Volcano Ark)',
        baichuan: 'Baichuan AI',
        stepfun: 'StepFun',
        yi: '01.AI',
        hunyuan: 'Tencent Hunyuan',
        'tencent-cloud-ti': 'Tencent Cloud TI',
        'baidu-cloud': 'Baidu AI Cloud',
        qiniu: 'Qiniu Cloud',
        mimo: 'Xiaomi MiMo',
        modelscope: 'ModelScope',
        ppio: 'PPIO',
        lanyun: 'Lanyun',
        tokenhub: 'Tencent Cloud TokenHub',
        longcat: 'Meituan LongCat'
      },
      modelRetiredTag: 'Retired',
      protocolNoticeNone: (provider) =>
        `${provider} does not return protocol support in its model list. After syncing, run "Detect models" to probe each model, otherwise agents may not be able to select it.`,
      protocolNoticeDismiss: 'Dismiss',
      copyModelId: 'Copy',
      copyApiKey: 'Copy key',
      copied: 'Copied',
      nonChatModelHint: 'Non-chat models do not appear in chat model selection.',
      modelDiscountBadge: 'Deal',
      apiAddress: 'API address',
      endpointNotConfigured: 'No endpoint configured',
      endpointDefaultBadge: 'Default',
      endpointSetDefault: 'Set as default',
      endpointAdd: 'Add endpoint',
      endpointDelete: 'Delete this endpoint',
      endpointKeepAtLeastOne: 'Keep at least one endpoint',
      endpointKindChat: 'Chat',
      endpointKindResponses: 'Responses',
      endpointKindMessages: 'Anthropic Messages',
      endpointKindGemini: 'Gemini native',
      endpointActualRequestLabel: (url) => `Actual request: ${url}`,
      endpointGeminiHostPlaceholder: 'https://generativelanguage.googleapis.com',
      endpointGeminiHostHint: 'Use the Gemini native host name, not a relay base URL',
      requestConfigChatEndpoints: 'Chat endpoints',
      requestConfigImageEndpoints: 'Image',
      // Honest copy: image endpoints do not fall back to the chat endpoint; empty = disabled.
      requestConfigImageGenerationHint: 'Used for /images/generations; leave it empty to disable image generation',
      requestConfigImageEditHint: 'Used for /images/edits; leave it empty to disable image editing',
      requestConfigImageBasePlaceholder: 'Base URL: https://example.com',
      overwrite: 'Override',
      requestConfig: 'Request configuration',
      requestConfigAddEndpoint: 'Add endpoint',
      requestConfigResponses: 'OpenAI Responses',
      requestConfigGemini: 'Gemini',
      requestConfigGeminiNative: 'Gemini (native)',
      requestConfigImageGeneration: 'Image generation',
      requestConfigImageEdit: 'Image edit',
      requestConfigAnthropicEndpoint: 'Anthropic',
      endpointTestAvailable: 'Available',
      endpointTestExistsParamError: 'Endpoint exists (parameter error)',
      endpointTestExistsAuthFailed: 'Endpoint exists but authentication failed',
      endpointTestExists: 'Endpoint exists',
      endpointTestMissing: 'Endpoint path not found',
      endpointTestUnreachable: 'Unreachable',
      endpointTestNoModel: 'Add a chat model before testing',
      endpointTestUnsupported: 'Test not supported yet',
      requestConfigBaseRequired: 'Base URL is required',
      close: 'Close',
      modelCostTitle: (context, input, output, cacheRead, currency) =>
        `Context ${context} · Input ${input}/M · Output ${output}/M${cacheRead === null ? '' : ` · Cache read ${cacheRead}/M`} · Currency ${currency}`,
      probeReasonModelNotActivated: 'This model is not activated for your account; activate it in the provider console and retry',
      probeReasonTimeout: 'timeout',
      probeReasonAuth: 'authentication',
      probeReasonRateLimit: 'rate limit',
      probeReasonBalance: 'insufficient balance',
      probeReasonNetwork: 'network error',
      probeReasonHttp4xx: 'HTTP 4xx',
      probeReasonHttp5xx: 'HTTP 5xx',
      probeReasonOther: 'other error',
      probeReasonEndpointUnsupported: 'this endpoint does not support the protocol',
      probeReasonEndpointMissing: 'no endpoint configured for the protocol',
      probeReasonNetworkError: 'network error',
      probeReasonCancelled: 'stopped',
      probeSkipNonTextGeneration: 'non-text generation model',
      probeSkipProviderDisabled: 'provider disabled',
      probeSkipNotChatModel: 'not a chat model',
      probeSkipProtocolNotConfigured: 'no protocol endpoint configured',
      detectionReasonShortNotActivated: 'Not activated',
      detectionReasonShortModelNotFound: 'Model not found',
      detectionReasonShortRetired: 'Retired',
      detectionReasonShortNoChannel: 'No channel',
      detectionReasonShortMissingKey: 'Missing key',
      typeAll: 'All',
      typeFilterLabel: 'Filter by model type',
      typeDeal: 'Free & deals',
      typeText: 'Text',
      typeImage: 'Image',
      typeEmbedding: 'Embedding',
      typeRerank: 'Rerank',
      typeSpeech: 'Speech',
      typeTranscription: 'Transcription',
      typeOcr: 'OCR',
      typeVideo: 'Video',
      typeVision: 'Vision',
      typeReasoning: 'Reasoning',
      capabilityToolsTitle: 'Supports tool calls',
      capabilitySourceInferred: 'Source not declared',
      capabilityResponsesTitle: 'Supports the OpenAI Responses API',
      protocolAnthropic: 'Anthropic Messages',
      protocolResponses: 'OpenAI Responses',
      protocolFilterChat: 'OpenAI Chat',
      protocolFilterResponses: 'OpenAI Responses',
      protocolFilterMessages: 'Anthropic Messages',
      protocolFilterGemini: 'Gemini native',
      capabilityReasoningTitle: 'Reasoning model',
      capabilityVisionTitle: 'Vision model',
      capabilityEmbeddingTitle: 'Embedding model',
      capabilityImageTitle: 'Image generation',
      capabilityVideoTitle: 'Video generation',
      capabilityRerankTitle: 'Rerank',
      capabilitySpeechTitle: 'Speech (TTS)',
      capabilityTranscriptionTitle: 'Transcription (ASR)',
      capabilityOcrTitle: 'OCR model',
      modelsHeading: 'Models',
      showModelFilters: 'Show filters',
      hideModelFilters: 'Hide filters',
      cancel: 'Cancel',
      selectAll: 'Select all',
      deselectAll: 'Deselect all',
      pickerSearchPlaceholder: 'Search models or providers…',
      pickerSelectModel: 'Select a model',
      pickerClearSelection: 'Clear selection',
      pickerFilters: 'Filters',
      pickerFilterCategories: 'Categories',
      pickerFilterProtocols: 'Protocols',
      pickerClearFilters: 'Clear filters',
      pickerFilteredCount: (count) => `Filtered · ${count} result${count === 1 ? '' : 's'}`,
      pickerCategoryVision: 'Vision',
      pickerCategoryAudio: 'Audio',
      pickerCategoryVideo: 'Video',
      pickerCategoryReasoning: 'Reasoning',
      pickerCategoryTools: 'Tools',
      pickerCategoryDeal: 'Deals & free',
      pickerTagDiscount: 'Discount',
      pickerEmptyNoModels: 'No models available yet',
      pickerEmptyNoMatch: 'No matching models',
      pickerEmptyNoMessages: 'No model supports the Messages protocol',
      pickerEmptyNoMessagesHint:
        'Configure an Anthropic endpoint for a model in Model Service, or detect whether it supports Messages',
      pickerEmptyNoImage: 'No model supports image generation',
      pickerEmptyNoImageHint: 'Configure an image generation endpoint in Model Service',
      pickerEmptyRetiredOnly: 'All available models are retired',
      pickerConfigureCustomModel: 'Configure custom models',
      pickerMessagesHint: (model) => `"${model}" does not support Messages; switching is recommended`,
      pickerImageHint: (model) => `"${model}" does not support image generation; switching is recommended`,
      pickerConstraintHint: (model) => `"${model}" is outside the current selection; switching is recommended`,
      pickerProviderDisabledHint: (model) => `"${model}" belongs to a disabled provider; switching is recommended`,
      connectionCheckTitle: 'Connection Check',
      connectionCheckModel: 'Model',
      connectionCheckApiKey: 'API Key',
      connectionCheckStart: 'Start Check',
      connectionCheckOrdinaryChat: 'Ordinary chat',
      connectionCheckGeminiNative: 'Gemini (native)',
      connectionCheckDirect: 'Claude Code direct',
      connectionCheckGateway: 'Claude Code gateway',
      connectionCheckFinal: 'Final Agent verdict',
      connectionCheckAgentReady: 'Agent runtime ready',
      connectionCheckAgentNotReady: 'Agent runtime not ready',
      connectionCheckAgentMixed: 'Chat works, but Agent runtime is not ready',
      connectionCheckAgentUsableDirect: 'Agent usable (direct Anthropic protocol)',
      connectionCheckAgentUsableGateway: 'Agent usable (converted via the model gateway)',
      connectionCheckAssistantUsable: 'Assistant usable (ordinary chat passed)',
      connectionCheckGatewayRequired: 'Enable the model gateway to use the Agent runtime',
      connectionCheckProbeTimeout: 'Direct probe timed out (the model may be slow; try again)',
      connectionCheckAgentUnconfirmedTimeout:
        'Unconfirmed (direct probe timed out) · retry or enable the gateway',
      connectionCheckOptionalRuntimeDisabled:
        'This model does not enable the Claude Code runtime (optional; does not affect Agent chat)',
      connectionCheckOptionalGatewayDisabled:
        'Model gateway is off (optional; does not affect Agent chat)',
      connectionSucceeded: 'Connection succeeded',
      connectionFailed: 'Connection failed',
      connectionReady: 'Configuration is ready for a live connection test',
      connectionNeedsConfig: 'Enable the provider and set an API key first',
      noChatModelForConnectionCheck: 'Add at least one chat-capable model first',
      connectionCheckProviderStatus: 'Provider',
      connectionCheckStatusEnabled: 'Enabled',
      connectionCheckStatusDisabled: 'Disabled',
      connectionCheckEnableProvider: 'Enable',
      connectionCheckDetailPrefix: 'Raw message: ',
      connectionCheckIrrelevantHint: 'Does not affect ordinary chat',
      connectionCheckReasonProviderDisabled: 'The provider is disabled. Enable it above and run the check again.',
      connectionCheckReasonMissingApiKey: 'No usable API key yet. Enter and save one first.',
      connectionCheckReasonUnauthorized: 'The provider rejected this key (401/403). Check the key and its model access.',
      connectionCheckReasonDns: 'DNS lookup failed. Check the API address, DNS and network.',
      connectionCheckReasonRefused: 'Connection refused. Check the host/port and whether the local service is running.',
      connectionCheckReasonTimeout: 'The request timed out. Check the network or proxy.',
      connectionCheckReasonTls: 'TLS/certificate verification failed. Check the certificate and proxy.',
      connectionCheckReasonProxy: 'The proxy connection failed. Check the system/custom proxy settings.',
      connectionCheckReasonModelNotFound: 'The model id is invalid, or this account has no access to it.',
      connectionCheckReasonHttp: (status) => `The provider returned HTTP ${status}. Check that status code.`,
      connectionCheckReasonForbidden: 'The provider refused access (403). Check that this key can use the model.',
      connectionCheckReasonNotFound: 'The endpoint does not exist (404). Check the API address.',
      connectionCheckReasonServerError: 'The provider had a server error (5xx). Try again later.',
      connectionCheckReasonInvalidResponse: 'The provider returned an unreadable response. Check the API address or proxy.',
      connectionCheckReasonUnknown: 'The check failed and the cause could not be classified (see raw message).',
      connectionCheckReasonRateLimited: 'The provider is rate limiting or overloaded. Try again later.',
      connectionCheckReasonProtocolUnsupported: 'This model does not support the Anthropic protocol (/v1/messages)',
      connectionCheckReasonProtocolUnsupportedHint:
        'Agents / Claude Code need this protocol: enable the agent gateway to translate it, or switch to a model that supports messages.',
      connectionCheckReasonModelRetired: 'This model has been retired by the provider. Pick another model.',
      connectionCheckAgentNeedsAnthropicEndpoint: 'This provider has no Anthropic endpoint, so agent runtimes are unavailable',
      connectionCheckAgentNeedsAnthropicEndpointHint: 'Ordinary chat is unaffected. Add an Anthropic endpoint or enable the gateway to use agents.',
      connectionCheckReasonModelUnavailable: 'No available channel for this model right now.',
      connectionCheckReasonGeminiNativeMissing: 'The Gemini native endpoint is not configured. Fill in the host name in the API address above.',
      connectionCheckReasonAccountBalance: 'Account balance or quota is insufficient; top up in the provider console',
      connectionCheckReasonGatewayDisabled: 'The model gateway is not enabled',
      connectionCheckReasonModelRuntimeDisabled: 'This model is not enabled for the Claude Code runtime',
      connectionCheckGatewayDisabledHint: 'Enable it to use Claude Code gateway routing; does not affect ordinary chat',
      connectionCheckEnableModelGateway: 'Enable gateway',
      connectionCheckEnvironment: 'Environment',
      connectionCheckProxy: 'Proxy',
      connectionCheckProxyDirect: 'Direct (no proxy)',
      connectionCheckProxySystem: 'Follow system',
      connectionCheckProxyCustom: 'Custom',
      connectionCheckTargetHost: 'Target host',
      connectionCheckNetworkDiagnosis: 'Network diagnosis',
      connectionCheckNetworkDiagnosisNone: 'No network-classified failure in this check.',
      connectionCheckProxyNote: 'The browser opening the site does not mean the app can connect: app requests use the platform proxy.',
      connectionCheckNetworkFailureHint: (mode) => `Currently ${mode}; if the browser can reach it but the app cannot, switch to a custom proxy or check the system proxy.`,
      connectionCheckCustomProxyFailureHint: (host) => `A custom proxy is configured but still fails: make sure it can reach ${host} (some proxies route by domain).`,
      connectionCheckOpenProxySettings: 'Open proxy settings',
      fetchModelsFailed: 'Could not fetch the model list: ',
      retry: 'Retry',
      modelSyncReasonNetwork: 'Network error. Check the network or proxy.',
      modelSyncReasonInvalidBaseUrl: 'The API address is invalid. Check its format.',
      modelSyncReasonProviderNotFound: 'The provider was not found. Refresh and try again.',
      modelSyncReasonModelListUnsupported: 'This provider has no model list. Add models manually.',
      modelSyncReasonUnknown: 'Unknown error. Please retry.',
      runtimeNotEnabledHint: 'This model does not enable the Claude Code runtime (optional; does not affect Agent chat)',
      modelSyncNeedsApiKey: 'Add an API key first',
      modelSyncInProgress: 'Syncing…',
      models: 'Models',
      modelId: 'Model ID',
      modelName: 'Model Name',
      addModel: 'Add Model',
      editModel: 'Edit Model',
      testModel: 'Test this model',
      saveModel: 'Save',
      removeModel: 'Remove',
      pinModel: 'Pin Model',
      unpinModel: 'Unpin Model',
      freeModel: 'Free model',
      freeModelHint: 'Only affects filtering and display; prices are unchanged. Turn off to fall back to price-based detection.',
      freeModelAutoHint: 'This model already costs 0, so it is detected as free automatically.',
      modelFreeTag: 'Free',
      noModels: 'No models yet',
      ungroupedModels: 'Ungrouped',
      syncModels: 'Sync Models',
      modelSyncTitle: 'Sync Model List',
      modelSyncAdded: 'Remote additions',
      modelSyncMissing: 'Missing remotely',
      modelSyncLocalSurplus: 'Local surplus (preset changed)',
      modelSyncLocalSurplusHint:
        'These models are no longer part of the current preset. They are deleted only when selected; uncheck to keep them.',
      modelSyncStaleHint: (count) =>
        `${count} model(s) are no longer part of the current preset. Clean them up from "Fetch model list".`,
      modelSyncApply: 'Apply Changes',
      modelSyncApplied: 'Model sync applied',
      modelSyncAppliedSummary: (added, updated, removed) => `Added ${added} · updated ${updated} · removed ${removed}`,
      modelRemovedNotice: (count) => `Removed ${count} model(s)`,
      modelsClearedToast: (count) => `Cleared ${count} model(s)`,
      modelSyncFailed: 'Model sync failed',
      modelSyncUpToDate: 'Models are up to date',
      modelSyncUpToDateHint: 'The remote model list matches the local configuration',
      modelSyncRemovedHint: 'These models were not returned by the remote provider. They are removed only after confirmation.',
      modelSyncAddSummary: 'Add {selected}/{total}',
      modelSyncRemoveSummary: 'Remove {selected}/{total}',
      modelTypeCapabilities: 'Model Type',
      modelChatProtocol: 'Request protocol',
      chatProtocolDefault: 'Default (chat/completions)',
      chatProtocolChatCompletions: 'OpenAI Chat (chat/completions)',
      chatProtocolResponses: 'OpenAI Responses',
      chatProtocolGemini: 'Gemini native',
      chatProtocolMessages: 'Anthropic Messages',
      chatProtocolEndpointMissing: 'endpoint not configured',
      chatProtocolToolHint: 'Non-default protocols do not support tool calls yet, so web search is unavailable for this model',
      agentProtocolSupport: 'Agent Protocol Support',
      chat: 'Chat',
      vision: 'Vision',
      embedding: 'Embedding',
      tools: 'Tools',
      reasoning: 'Reasoning',
      imageGeneration: 'Image',
      videoGeneration: 'Video',
      rerank: 'Rerank',
      speech: 'Speech',
      transcription: 'Transcription',
      ocr: 'OCR',
      claudeCodeAgent: 'Claude Code Agent',
      openaiAgents: 'OpenAI Agents',
      newProviderName: 'New Model Provider'
    },
    preferences: {
      language: 'Language',
      displayStyle: 'Display Style',
      timeZone: 'Time zone',
      timeZoneFollowSystem: 'Follow system',
      timeZoneSearch: 'Search time zones',
      timeZoneUnavailable: 'The system time zone is unavailable; times are shown in UTC.',
      timeZoneOpenTimesHint: 'Open times are calculated in the time zone selected here.',
      timeZoneOpenTimesHintInfo: 'Time zone explanation',
      proxyMode: 'Proxy Mode',
      proxyAddress: 'Proxy Address',
      proxyBypassRules: 'Proxy Bypass Rules',
      proxyRequestHint: 'App requests use the proxy settings here; the browser reaching a site does not mean the app can.',
      proxyRequestHintInfo: 'Proxy settings explanation',
      proxySelfTest: 'Test proxy',
      proxySelfTestRunning: 'Testing…',
      proxySelfTestPassedViaProxy: (status, seconds) => `Reached the target site through the proxy (HTTP ${status} · ${seconds}s)`,
      proxySelfTestReachable: (status, seconds) => `Reached the target site (HTTP ${status} · ${seconds}s)`,
      proxySelfTestNotApplied: (resolvedProxy) =>
        `Proxy check: not in effect (a proxy is configured, but the network stack resolved "${resolvedProxy}", so this request went direct)`,
      proxySelfTestProxyNotRunning: (endpoint) =>
        `Proxy check: failed (the local proxy ${endpoint} did not answer: it is not running, or the port is wrong)`,
      proxySelfTestLocalNetwork: 'This machine has no working network: the probe that bypasses the proxy failed too',
      proxySelfTestLocalNetworkHint:
        'First confirm this machine can reach the internet (Wi-Fi / cable / VPN); recheck the proxy address and port once the network is back.',
      proxySelfTestProxyAfterProbe: (endpoint) =>
        `This machine's network works, but the proxy server itself cannot be reached (${endpoint})`,
      proxySelfTestProxyAfterProbeHint:
        'The comparison probe confirmed this machine can reach the internet: check the proxy address and port.',
      proxySelfTestCauseUnknownHint: 'No comparison result was obtained this time, so the cause cannot be told yet; try again.',
      proxySelfTestProxyAnsweredBadly: (sentence) =>
        `The request through the proxy failed: the proxy endpoint answers, but the proxy itself returned an error (${sentence})`,
      proxySelfTestUnattributable: (endpoint) => `Cannot reach the proxy server itself (${endpoint}); cause unknown`,
      proxySelfTestTargetReturnedBad: (status) =>
        `The target site returned HTTP ${status}. Check that status code.`,
      proxySelfTestTargetRejected: (status, host) =>
        `Reached the target site; it asks for authentication (HTTP ${status}) · ${host}`,
      proxySelfTestAuthenticationHint:
        'This check sends no key, so a 401 is expected; it says nothing about whether the proxy is in effect.',
      proxySelfTestTargetDenied: (status, host) =>
        `Reached the target site; the site refused the request (HTTP ${status}) · ${host}`,
      proxySelfTestDeniedHint:
        'The request reached the site and was turned away there (it may not allow unauthenticated access, or a guard stepped in); this says nothing about whether the proxy is in effect.',
      proxyRejectedEmpty: 'Enter a proxy address first.',
      proxyRejectedUnsupportedProtocol: 'Only http, https and socks5 addresses are supported; write it as `http://host:port`.',
      proxyRejectedUnparsable: 'That proxy address cannot be parsed; write it as `http://host:port` or `socks5://host:port`.',
      proxyRejectedBypassRule: (rules) =>
        `These bypass rules cannot be honoured: ${rules}. Only host names, \`*.domain\`, \`<local>\` and \`*\` are supported — not ports or CIDR ranges.`,
      proxySocks5Implicit: 'No protocol given, so this is read as socks5; if your proxy speaks HTTP, write `http://host:port`.',
      proxyAddressPlaceholder: 'e.g. socks5://127.0.0.1:6153',
      proxyBypassPlaceholder: 'localhost,127.0.0.1,::1',
      proxySystem: 'System Proxy',
      proxyCustom: 'Custom Proxy',
      proxyNone: 'No Proxy',
      chinese: '中文',
      english: 'English',
      system: 'System',
      light: 'Light',
      dark: 'Dark',
      version: {
        current: 'Current version',
        latest: 'Latest version',
        unknown: 'Unknown',
        check: 'Check for updates',
        justChecked: 'Just checked',
        autoCheck: 'Check for updates at startup',
        autoHint: 'At most once a day',
        autoOffLine: 'Automatic checks are off. To check once now, use "Check for updates" on the right.',
        unavailableLine: 'this does not mean there is no newer version.',
        lastCheckedAt: (time) => `Last checked: ${time}`,
        pill: {
          upToDate: 'Up to date',
          available: 'Update available',
          unavailable: 'Cannot tell',
          checking: 'Checking',
          notChecked: 'Not checked yet',
          autoOff: 'Automatic checks are off'
        }
      }
    },
    about: {
      title: 'About',
      tagline: 'A local-first AI workspace: platform plus removable modules',
      settingsWithUpdate: 'Settings, an update is available',
      action: {
        update: 'Update now',
        updateAvailable: 'An update is available; open About',
        updateToVersion: (version) => `Version ${version} available`,
        updateNoVersion: 'Update available',
        updateToVersionLabel: (version) => `Version ${version} available; open About`
      },
      links: {
        changelog: 'Release notes',
        docs: 'Documentation',
        site: 'Website',
        feedback: 'Report a problem',
        actionView: 'View',
        actionFeedback: 'Feedback',
        openFailed: 'The browser did not open. Try again later.'
      },
      notes: {
        title: 'What changed',
        truncated: 'This note is long, so only the beginning is shown; see Release notes for the full text'
      }
    },
    notifications: {
      deliveryReason: {
        desktopDisabled: notificationCopy['zh-CN']['notification.deliveryReason.desktopDisabled'],
        pushUnavailable: notificationCopy['zh-CN']['notification.deliveryReason.pushUnavailable'],
        systemUnsupported: notificationCopy['zh-CN']['notification.deliveryReason.systemUnsupported'],
        handedToSystem: notificationCopy['zh-CN']['notification.deliveryReason.handedToSystem'],
        sendFailedUnknown: notificationCopy['zh-CN']['notification.deliveryReason.sendFailedUnknown'],
      },
      channelsHeading: 'Delivery Channels',
      channelsDescription:
        'Control how the platform delivers messages. These are platform-level switches and apply across all products.',
      scopeNote:
        'Keep at least one lightweight channel enabled. Desktop delivery is useful away from the app, while popups are better for events that need immediate attention.',
      desktopEnabled: 'Desktop notifications',
      desktopDescription: 'Use system notifications even when the app is not the active window.',
      toastEnabled: 'In-app toasts',
      toastDescription: 'Show lightweight banners inside the app for routine status changes and reminders.',
      popupEnabled: 'High-priority popups',
      popupDescription: 'Show stronger in-app popups for events that need immediate attention.',
      bell: 'Notifications',
      bellUnread: (count) => `${count} unread notifications, open the notification center`,
      centerTitle: 'Notifications',
      footerInfoCenter: 'You cannot turn individual ones off; read ones can be cleared, and the rest age out of the retention window.',
      footerInfoLine: 'Everything is recorded in the notification center. Whatever should show on the desktop does, and the same thing never repeats.',
      footerInfoHint: 'On this device a notification disturbs you once: if desktop alerts are on it shows on the desktop and does not repeat in the app; only when desktop is off, the system does not support desktop notifications, or sending fails does it fall back to the in-app hint. We cannot read whether notifications are turned off in the system, so we do not fall back a second time and do not repeat the alert. Whether an event is pushed to a channel follows its switch under "Push reminders" above, and the channel must also be enabled and available.',
      centerUnreadGroup: 'Unread',
      centerEarlierGroup: 'Earlier',
      centerMarkAllRead: 'Mark all as read',
      centerOpenSettings: 'Open settings',
      centerMarkRead: 'Mark as read',
      centerReadDone: 'All marked as read',
      centerDeleteRead: 'Delete read',
      centerDeleteReadConfirm: 'Delete every read notification? This cannot be undone; unread notifications are not deleted.',
      centerDeleteReadDone: (count) => `Deleted ${count} read notifications`,
      centerDeleteReadEmpty: 'There are no read notifications to delete.',
      centerCancel: 'Cancel',
      sendTest: 'Send a test notification',
      sendTestSent: 'Sent — a banner appears in the top right and goes away after six seconds. Click it to open the notification centre.',
      sendTestToastOff: 'Sent — in-app banners are off, so nothing appears in the top right. It is in the notification centre; open the bell.',
      sendTestFailed: 'Not sent — this notification was not recorded. Try again in a moment.',
      sendTestDesktopQueued: 'The desktop alert was handed to the system; no banner usually means the system muted or blocked it.',
      sendTestDesktopFailed: (reason) => `The desktop alert did not go out: ${reason}`,
      toastClose: 'Dismiss this notification',
      desktopSystemGateHint:
        'The system draws the banner and we cannot read its notification switch. If no banner appears, open System Settings › Notifications › MacroBay, allow notifications, then press "Send a test notification" again.',
      desktopPermissionGranted: 'The system allows desktop notifications',
      desktopPermissionDenied: 'System notifications are off. Open System Settings › Notifications › MacroBay',
      desktopPermissionUnknown: 'Could not check whether the system allows notifications',
      desktopPreferenceKept: 'Your choice here is saved and takes effect once the system allows notifications.',
      channelBlockedAdapterNotSupported: 'Notifications cannot be delivered to this type of channel; choose a supported type.',
      channelBlockedCredentialMissing: 'No credential is saved for this channel; add one in the channel settings before it can send.',
      channelBlockedNotEnabled: 'This channel is not enabled, or its runtime is not up; enable it in the channel settings.',
      sendTestHint:
        'This only proves the pipeline works; it describes no real event. Whether the desktop banner appears is up to the system — if you do not see it, allow notifications in System Settings as described above and press the button again.',
      centerRecordedGroup: 'Recorded only',
      centerExpand: 'Show more',
      centerCollapse: 'Show less',
      centerEmptyHint: 'Failures and system problems will appear here.',
      centerStaleNotice: 'Could not refresh — showing what was read last time.',
      centerReload: 'Reload',
      centerLinkFailed: 'That link could not be opened. Try again in a moment.',
      centerUnknownHint: 'Bulk actions are unavailable for now: notifications cannot be read right now.',
      /** The poster row inside a notification detail (#46); the four state words carry no parameters. */
      detail: {
        back: 'Back',
        entry: 'Details',
        group: 'Delivery',
        text: 'Text',
        state: {
          sent: 'Sent',
          unconfirmed: 'Awaiting receipt',
          failed: 'Not sent',
        },
        poster: {
          label: 'Poster',
          state: {
            noImage: 'No poster in this edition',
          },
          counts: {
            all: (count) => `${count} channels`,
            partial: (failed, total) => `${failed}/${total}`,
          },
          value: {
            separator: '·',
          },
          reason: {
            timeout: 'render timed out',
            renderFailed: 'render failed',
            tooLarge: 'poster too large',
            channelRefused: 'the channel refused it',
            channelUnavailable: 'channel unavailable',
            imageUnavailable: 'poster unavailable',
            multiple: 'several reasons',
          },
          hint: {
            unsupportedChannels: (count) => `${count} channel${count === 1 ? '' : 's'} cannot receive images; not counted`,
            channelLine: (channel, reason) => `${channel}: ${reason}`,
          },
        },
      },
    },
    webSearch: {
      title: 'Web Search',
      subtitle: 'Web search and page fetch for assistants.',
      general: 'General',
      searchProviders: 'Search providers',
      fetchProviders: 'Fetch providers',
      defaultBadge: 'Default',
      defaultCapabilities: 'Set as default capabilities',
      defaultCapabilitiesHint: 'Choose which capabilities this provider handles by default',
      defaultCapabilitiesMovedHint: 'Default capabilities are configured in General settings.',
      deferredBadge: 'Unavailable',
      moreProviders: (count) => `More providers (${count} unavailable)`,
      railNoteTitle: 'Notes',
      railGroupsHint: 'A provider can appear in both groups; "Default" reflects that group’s capability.',
      railNote: '"Unavailable" means planned but not usable in this version; the default provider applies to every assistant, and a single assistant can override it in its own settings.',
      enabled: 'Enabled',
      disabled: 'Disabled',
      providerSettings: 'Provider Settings',
      generalSettings: 'General Settings',
      searchWithDate: 'Attach current date',
      searchWithDateHint: 'Tells the model what "today" is; it does not affect historical asOf queries',
      maxResults: 'Max results',
      maxResultsHint: 'How many results one search returns (1–10)',
      defaultSearchProvider: 'Default search provider',
      defaultSearchProviderHint: 'A single assistant can override this',
      defaultFetchProvider: 'Default fetch provider',
      defaultFetchProviderHint: 'Used to fetch page text',
      summaryDefaultSearch: 'Search default',
      summaryFetch: 'Fetch default',
      summaryMaxResults: 'Max',
      summaryResultUnit: 'results',
      summaryCutoff: 'Cutoff',
      summaryBlacklist: 'Blacklist',
      summaryBlacklistUnit: 'domains',
      summaryWithDate: 'Attach date',
      summaryOn: 'On',
      summaryOff: 'Off',
      policyTab: 'Policy',
      providersTab: 'Providers',
      savePolicy: 'Save',
      defaultProvidersSection: 'Default providers',
      defaultProvidersHint: 'Only enabled providers are selectable; disabled ones are greyed out with a reason',
      defaultSearchRow: 'Search default',
      defaultFetchRow: 'Fetch default',
      resultsSection: 'Results',
      providerOptionReason: (name, reason) => `${name} (${reason})`,
      optionMissingKey: 'Missing key',
      providerFilterAll: 'All',
      providerFilterSearch: 'Search',
      providerFilterFetch: 'Fetch',
      providerFilterDisabled: 'Disabled',
      providerTableName: 'Name',
      providerTableCapabilities: 'Capabilities',
      providerTableStatus: 'Status',
      providerTableDefault: 'Default',
      providerTableCredentials: 'Credentials',
      defaultSearchBadge: 'Search default',
      defaultFetchBadge: 'Fetch default',
      defaultReadonlyHint: 'Read-only: change default providers in Policy.',
      credentialKeySaved: (count) => (count ? `Key saved (${count} chars)` : 'Key saved'),
      credentialKeyMissing: 'Key not configured',
      credentialBasicSaved: 'Basic Auth saved',
      credentialBasicMissing: 'Basic Auth not configured',
      credentialNone: 'No credentials needed',
      configureProvider: 'Configure',
      deferredProviderHint: 'Planned, but not usable in this version.',
      drawerTitle: (name) => `Configure · ${name}`,
      drawerDefaultHint: 'Read-only: default capabilities are set in Policy',
      drawerDefaultHintInfo: 'Default capabilities explanation',
      toggleImmediateHint: 'Takes effect immediately',
      builtinApiHost: 'Built-in address, read-only',
      capabilityJoin: ' · ',
      searchUnavailableDisabled: 'Search unavailable: the default provider is disabled',
      searchUnavailableMissingKey: 'Search unavailable: missing API key',
      searchChainTitle: 'Search chain',
      searchChainEmpty: 'No search provider is available yet',
      searchStatusAvailable: 'Available',
      searchStatusFreeQuotaExhausted: 'Free quota exhausted',
      searchStatusTemporarilyUnavailable: 'Temporarily unavailable',
      searchStatusCredentialUnavailable: 'Credential unavailable',
      searchStatusPaidBalanceInsufficient: 'Insufficient balance',
      searchStatusInactive: 'Inactive',
      searchStatusUnconfigured: 'Unconfigured',
      searchStatusDisabled: 'Disabled',
      searchResetAt: (time) => `Restores at: ${time}`,
      searchInactiveHint: 'Enable it in Model settings',
      credentialManagedByModel: 'Managed in Model settings',
      fetchUnavailableDisabled: 'Page reading unavailable: the default provider is disabled',
      fetchUnavailableMissingKey: 'Page reading unavailable: missing API key',
      compression: 'Content compression',
      compressionMethod: 'Method',
      compressionMethodHint: 'RAG compression lands later',
      compressionNone: 'None',
      compressionCutoff: 'Cutoff',
      compressionRagDeferred: 'RAG (unavailable)',
      cutoffLimit: 'Cutoff limit',
      cutoffLimitHint: 'Text beyond this is truncated so whole pages do not fill the model',
      cutoffUnit: 'Cutoff unit',
      cutoffChars: 'Characters',
      cutoffTokens: 'Tokens',
      compressionEffect: (limit, unit) => `Effect: page text over ${limit} ${unit} is truncated; the first ${limit} ${unit} goes to the model.`,
      blacklist: 'Result blacklist',
      blacklistDomains: 'Domains',
      blacklistPlaceholder: 'Type a domain and press Enter, e.g. example.com / *.example.com',
      blacklistHint: 'Matching results are filtered before they reach the model',
      removeTag: (tag) => `Remove ${tag}`,
      subscriptionsDeferred: 'Subscription sync is a later capability. This version keeps only the settings seam.',
      apiKey: 'API Key',
      getApiKey: 'Get API Key',
      docs: 'Docs',
      fetchApiHostNote: 'Built-in direct fetch; no address needed',
      apiKeyRequiredHint: 'Required for authentication',
      invalidApiKeyError: (status) => `Invalid or expired API key (${status})`,
      missingApiKey: 'API key missing or invalid',
      apiKeyPlaceholder: 'Paste the API key (required)',
      savedApiKeyPlaceholder: 'API key saved. Leave blank to keep it',
      savedApiKeyMaskHint: 'The full key is never shown (security policy). Enter a new key to replace it.',
      savedKeyLength: (count) => `Saved (${count} chars)`,
      invalidApiKeyWithLength: (status, count) =>
        `Invalid or expired API key (${status}) · ${count} characters are saved; make sure the whole key was pasted`,
      invalidApiKeyCheckHint: 'Make sure the whole key was pasted (these keys are long), or regenerate it and paste again.',
      providerResponseInvalid: 'The provider did not return JSON (missing Accept header or unsupported endpoint capability).',
      noApiKeyHint: 'No key yet',
      showApiKey: 'Show API key',
      hideApiKey: 'Hide API key',
      replaceApiKey: 'Replace key',
      editApiKey: 'Edit API key',
      clickToReplace: 'Click to replace the key',
      revealApiKeyFailed: 'Could not read the saved key; keeping the mask.',
      revealApiKeyUnavailable: 'This build cannot reveal a saved key; close the app and open it again to restore it.',
      copyApiKey: 'Copy key',
      apiKeyCopied: 'Copied',
      revealApiKeyBridgeFailed: 'Could not reach the main process — you can try again.',
      revealApiKeyMissing: 'No saved key was found (it may have been removed).',
      retry: 'Retry',
      apiKeyRevealedHint: 'Full key visible; hides automatically after 30s (or on blur).',
      removeApiKey: 'Remove key',
      removeApiKeyConfirm: 'You will need to enter it again. Remove this key?',
      removeApiKeyConfirmAction: 'Remove',
      cancel: 'Cancel',
      apiHost: 'API Host',
      engines: 'Engines',
      enginesPlaceholder: 'Separate multiple engines with commas',
      basicAuthUsername: 'Basic Auth username',
      basicAuthPassword: 'Basic Auth password',
      enableProvider: 'Enable provider',
      checkProvider: 'Check provider',
      checkingProvider: 'Checking',
      checkSucceeded: 'Check succeeded',
      checkFailed: 'Check failed',
      saveProvider: 'Save provider',
      saveKeyAndAdvanced: 'Save key & advanced',
      savedImmediately: (enabled) => (enabled ? 'Enabled' : 'Disabled'),
      unsavedChanges: 'Unsaved changes',
      saveFailed: 'Save failed',
      toggleSaveFailed: 'Failed to save the toggle',
      defaultSaveFailed: 'Failed to save default capabilities',
      saveSettings: 'Save settings',
      saved: 'Saved',
      unsaved: 'Unsaved',
      loadFailed: 'Failed to load Web Search settings',
      noProviders: 'No providers available',
      providerDisabledHint: 'This provider is planned but not usable in this version.',
      currentInternetOnly: 'Web Search queries the current internet only; it is not replayable historical evidence.',
      capabilitySearchKeywords: 'Keyword search',
      capabilityFetchUrls: 'URL fetch',
      capabilitySearchShort: 'Search',
      capabilityFetchShort: 'Fetch',
      endpoint: 'Endpoint',
      phaseAvailable: 'Connected',
      phaseAvailableHint: 'This provider is connected; it does not mean it is configured and usable.',
      phaseDeferred: 'Unavailable'
    },
    storageCache: {
      title: 'Storage and Cache',
      subtitle: 'Rebuildable derived caches only. Credentials, messages, and source data are out of scope.',
      loading: 'Loading caches…',
      refresh: 'Refresh',
      dryRun: 'Dry run',
      dryRunHint: 'Preview only, no deletion',
      metaSummary: (caches, size, clearable, sensitive) =>
        `${caches} caches · ${size} total · ${clearable} clearable${sensitive > 0 ? ` · ${sensitive} hold user content` : ''}`,
      columnName: 'Cache',
      columnSize: 'Size',
      columnRecords: 'Records',
      columnStatus: 'Status',
      columnUpdated: 'Updated',
      columnActions: 'Actions',
      clear: 'Clear',
      compact: 'Compact',
      recheck: 'Recheck',
      recheckFailed: 'Recheck failed',
      flagSensitive: 'User content',
      filterEmpty: 'No caches in this category',
      emptyValue: 'None',
      ownerPlatform: 'Platform',
      ownerProduct: (productId) => `Product: ${productId}`,
      tabAll: 'All',
      tabPlatform: 'Platform',
      tabAiRuntime: 'AI runtime',
      tabProducts: 'Products',
      tabDerivedData: 'Derived data',
      categoryPlatform: 'Platform',
      categoryAiRuntime: 'AI runtime',
      categoryProduct: 'Product',
      categoryDerivedData: 'Derived data',
      statusReady: 'Ready',
      statusEmpty: 'Empty',
      statusInspectionFailed: 'Inspection failed',
      statusSucceeded: 'Succeeded',
      statusFailed: 'Failed',
      statusSkipped: 'Skipped',
      neverInspected: 'Not inspected',
      fieldKind: 'Kind',
      fieldDurability: 'Durability',
      fieldSensitivity: 'Sensitivity',
      fieldLastUpdated: 'Updated',
      fieldRecordCount: 'Records',
      fieldSize: 'Size',
      fieldWarnings: 'Effects',
      fieldBackupPolicy: 'Backup',
      operationFailed: 'Cache operation failed',
      errorReasonNotFound: 'This cache no longer exists',
      errorReasonNotClearable: 'This kind of cache cannot be cleared',
      errorReasonNotCompactable: 'This kind of cache cannot be compacted',
      errorReasonInProgress: 'The previous operation has not finished yet',
      errorReasonDenied: 'This operation is not permitted',
      errorReasonProviderFailed: 'The cache itself failed while clearing or compacting',
      errorReasonInspectionFailed: 'The check did not finish',
      errorReasonRequiresProduct: 'Install the owning module first',
      errorReasonRuntimeActive: 'The app is using this cache; stop it before changing the cache',
      errorReasonUnavailable: 'The specific reason was not available this time',
      staleDataNotice: 'Could not refresh; the rows below are from the last successful read.',
      confirmClear: (name) => `Clear cache "${name}"?`,
      confirmCompact: (name) => `Compact cache "${name}"?`,
      confirmSensitiveClear: 'This cache contains user content or secret references. Derived results will be rebuilt after clearing.',
      confirmSensitiveCompact: 'This cache may delete derived records during compaction to reclaim space.',
      confirmDerivedWarning: 'Only registered derived caches are affected here; source-of-truth data and credentials are not deleted.',
      confirmDryRunHint: 'Dry run is enabled, so this action will only simulate the result.',
      historyTitle: 'Operations',
      historyEmpty: 'No operations yet',
      historyColumnCache: 'Cache',
      historyUnknownCache: 'Removed cache',
      historyColumnOperation: 'Operation',
      historyColumnResult: 'Result',
      historyColumnTime: 'Time',
      quarantineTitle: 'Quarantine copies',
      quarantineWhat: 'When a stored file is found corrupt, the app keeps an untouched copy with a timestamp for later inspection. Copies are never read; deleting one does not affect settings or data in use — you only lose that evidence.',
      quarantineWhatAria: 'About quarantine copies',
      quarantineEmpty: 'No quarantine copies right now. When a stored file is found damaged, its untouched copy appears here.',
      quarantineColumnFile: 'File',
      quarantineColumnLocation: 'Location',
      quarantineColumnSize: 'Size',
      quarantineColumnModified: 'Modified',
      quarantinePartial: (directories) => `${directories} folder(s) could not be read, so this list may be incomplete.`,
      quarantineTruncated: (listed) => `Only the first ${listed} copies are listed; the rest were not scanned.`,
      historyDryRun: 'dry run',
      operationClear: 'Clear',
      operationCompact: 'Compact',
      operationInvalidate: 'Invalidate',
      backupExclude: 'Excluded from backup',
      backupInclude: 'Included in backup',
      backupMetadataOnly: 'Metadata only',
      toastCleared: (name, dryRun) => dryRun ? `Dry-run clear completed for "${name}"` : `Cleared "${name}"`,
      toastCompacted: (name, dryRun) => dryRun ? `Dry-run compaction completed for "${name}"` : `Compacted "${name}"`,
      toastSkipped: (name) => `No changes were needed for "${name}"`,
      kindMemory: 'Memory',
      kindRuntimeHandle: 'Runtime handle',
      kindJsonFile: 'JSON file',
      kindSqliteDerived: 'SQLite derived data',
      kindLocalStorage: 'Local storage',
      kindParquetPartition: 'Parquet partition',
      durabilitySessionOnly: 'Session only',
      durabilityPersistedDerived: 'Persisted derived',
      durabilityRebuildable: 'Rebuildable',
      durabilityUserDataLike: 'User-data-like',
      sensitivityNone: 'None',
      sensitivityContainsUserContent: 'Contains user content',
      sensitivityContainsSecretRef: 'Contains secret references'
    }
  }
}

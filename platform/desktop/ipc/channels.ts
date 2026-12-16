export const IpcChannels = {
  appInfo: 'platform:app-info',
  productSummaries: 'platform:product-summaries',
  windowMinimize: 'platform:window-minimize',
  windowMaximize: 'platform:window-maximize',
  windowClose: 'platform:window-close',
  windowIsMaximized: 'platform:window-is-maximized',
  windowMaximizedChanged: 'platform:window-maximized-changed',
  windowSetMinimumSize: 'platform:window-set-minimum-size',
  windowResetMinimumSize: 'platform:window-reset-minimum-size',
  windowMenuList: 'platform:window-menu-list',
  windowMenuPopup: 'platform:window-menu-popup',
  windowMenuChanged: 'platform:window-menu-changed',
  shellOpenExternal: 'platform:shell-open-external',
  shellOpenPath: 'platform:shell-open-path',
  shellOpenFileWithApp: 'platform:shell-open-file-with-app',
  externalAppsListInstalled: 'platform:external-apps-list-installed',
  externalAppsLaunchWorkspace: 'platform:external-apps-launch-workspace',
  appQuoteToMain: 'platform:app-quote-to-main',
  dialogSelectDirectory: 'platform:dialog-select-directory',
  dialogSelectFiles: 'platform:dialog-select-files',
  appReadTextFile: 'platform:app-read-text-file',
  appSaveClipboardImage: 'platform:app-save-clipboard-image',
  /**
   * 把一段字节存成用户选的文件的唯一入口（导出 xlsx 走它）。
   *
   * **渲染层只给「建议文件名 + 字节」，不给路径**——路径由 main 的保存对话框让用户选。
   * 开了「传路径给我、我帮你写」这个口子，任何页面都能往任意位置写文件。
   */
  appSaveFile: 'platform:app-save-file',
  // 重启应用：只在「界面与主进程版本不一致」这类必须整包重启的原因下使用（`needs-restart`）。
  appRelaunch: 'platform:app-relaunch',
  settingsGet: 'platform:settings-get',
  settingsUpdate: 'platform:settings-update',
  /** 启动期读设置失败后的恢复面（状态 / 重试读取 / 显式重置设置文件）。 */
  settingsRecovery: 'platform:settings-recovery',
  /**
   * 更新提示（「知道有新版本 + 给下载入口」）三条，只读一态 + 两个动作。
   *
   * - `get-state` 在**所有**模式下都注册：界面要拿到「开发态」这个值，否则只能靠猜；
   * - 另外两条只在装好的包里注册：不存在的通道发不出请求，「零出网」由「没有那条路」保证；
   * - `open-link` **不收地址**：地址与白名单都在主进程，渲染层只发「打开」这个动作。
   */
  updatesGetState: 'platform:updates-get-state',
  updatesCheckNow: 'platform:updates-check-now',
  updatesOpenLink: 'platform:updates-open-link',
  /**
   * 结论落定后的广播（成功与失败都算）。小点的唯一来源就是它：
   * 壳层挂载时用 `get-state` 取一次初值，之后只订阅，不轮询、不自己比版本号。
   * 载荷是那一刻的投影 `UpdateCheckProjection`，**不是事件对象**。
   */
  updatesChanged: 'platform:updates-changed',
  /**
   * 取「这一版」的更新说明。**无载荷**：版本由主进程从自己的结论取，渲染层不传任何东西。
   * 返回节点，不返回原文——远端文字只能在主进程里变成受控结构。
   */
  updatesGetReleaseNotes: 'platform:updates-get-release-notes',
  channelsCatalog: 'platform:channels-catalog',
  channelsList: 'platform:channels-list',
  /**
   * 只读投影：通知设置页的「发送到通道」行读它（可投递 + 绑定目标数）。
   * **不在这里改通道配置**——通知页一旦能改，就又有了第二个配置入口。
   */
  channelsListDeliveryTargets: 'platform:channels-list-delivery-targets',
  channelsGet: 'platform:channels-get',
  channelsCreate: 'platform:channels-create',
  channelsUpdate: 'platform:channels-update',
  channelsDisable: 'platform:channels-disable',
  channelsRequestEnable: 'platform:channels-request-enable',
  channelsRestart: 'platform:channels-restart',
  channelsDelete: 'platform:channels-delete',
  channelsCredentialBegin: 'platform:channels-credential-begin',
  channelsCredentialSubmit: 'platform:channels-credential-submit',
  channelsCredentialRotate: 'platform:channels-credential-rotate',
  channelsPolicyBegin: 'platform:channels-policy-begin',
  channelsPolicyCreate: 'platform:channels-policy-create',
  channelsListAudits: 'platform:channels-list-audits',
  channelsRuntimeStatus: 'platform:channels-runtime-status',
  channelsListDeliveryAttempts: 'platform:channels-list-delivery-attempts',
  channelsListDeliveryAudits: 'platform:channels-list-delivery-audits',
  /**
   * 只读：设置页日志面板的「运行异常」按频道分页读（keyset 游标，服务端夹 limit ≤ 200）。
   * 面板不新增第二份存储——数据就是运行审计表本身，随频道删除级联。
   */
  channelsListRuntimeAudits: 'platform:channels-list-runtime-audits',
  /**
   * 真发一条测试消息到该频道当前绑定的会话。回执三态：受理 / 已交给通道但未确认 / 失败给平台词。
   * **没有「已送达」**——我们能证明的只是通道接受了。
   */
  channelsSendTestMessage: 'platform:channels-send-test-message',
  /** 助手聊天里的图消息「发到频道」：投影（有没有可用通道）+ 一条发送动作。 */
  channelsImageTarget: 'platform:channels-image-target',
  channelsSendMessageImage: 'platform:channels-send-message-image',
  channelsListPolicies: 'platform:channels-list-policies',
  channelsDeletePolicy: 'platform:channels-delete-policy',
  channelsListConversations: 'platform:channels-list-conversations',
  /**
   * 「打开这条频道的会话」：只收频道 id + 对话 id，**不回会话 id**。会话 id 留在主进程里被用掉，
   * 渲染层拿到的是「可以跳了」或一个具名原因。
   */
  channelsOpenConversation: 'platform:channels-open-conversation',
  channelsSetTarget: 'platform:channels-set-target',
  channelsListCandidates: 'platform:channels-list-candidates',
  channelsAllowCandidate: 'platform:channels-allow-candidate',
  channelsIgnoreCandidate: 'platform:channels-ignore-candidate',
  modelProvidersList: 'platform:model-providers-list',
  modelProvidersUpsert: 'platform:model-providers-upsert',
  modelProvidersRemove: 'platform:model-providers-remove',
  modelProvidersSetEnabled: 'platform:model-providers-set-enabled',
  modelProvidersAddOrUpdateModel: 'platform:model-providers-add-or-update-model',
  modelProvidersRemoveModel: 'platform:model-providers-remove-model',
  modelProvidersSetDefaultChatModel: 'platform:model-providers-set-default-chat-model',
  modelProvidersTestConnection: 'platform:model-providers-test-connection',
  modelProvidersRunRuntimeChecks: 'platform:model-providers-run-runtime-checks',
  modelProvidersGetRuntimeCheckReport: 'platform:model-providers-get-runtime-check-report',
  /** 全局读口：巡检结论是全局的，不属于任何单个模型的检查报告。 */
  modelProvidersGetInUseRetired: 'platform:model-providers-get-in-use-retired',
  modelProvidersPreviewModelSync: 'platform:model-providers-preview-model-sync',
  modelProvidersApplyModelSync: 'platform:model-providers-apply-model-sync',
  /**
   * PLAT-82：「检测模型」重定义为联通性 + 协议支持探测（主进程执行、结果只存内存）。
   * invoke：开始 / 取消；event：一模型一条进度 + run 结束。
   */
  modelProvidersDetectModels: 'platform:model-providers-detect-models',
  modelProvidersCancelModelDetection: 'platform:model-providers-cancel-model-detection',
  modelProvidersDetectionProgress: 'platform:model-providers-detection-progress',
  modelProvidersDetectionDone: 'platform:model-providers-detection-done',
  /**
   * PLAT-58：产品 owner 决定允许在 UI 中显式查看已保存的模型供应商 Key。
   * 只读、按需（点击眼睛才读）、Main 侧严格校验 providerId，且绝不打印该值。
   */
  modelProvidersRevealApiKey: 'platform:model-providers-reveal-api-key',
  modelProvidersSetCustomHeaders: 'platform:model-providers-set-custom-headers',
  /**
   * PLAT-63 第二阶段 B：图像生成（仅当供应商配置了 `imageEndpoints.generation`）。
   * 主进程校验参数、解析 Key 并发请求；返回 base64（≤2MB/张），绝不写日志。
   */
  modelProvidersGenerateImage: 'platform:model-providers-generate-image',
  modelProvidersRevealCustomHeaders: 'platform:model-providers-reveal-custom-headers',
  /** 模型服务连接检查里「开启网关」那一步；沿用原 agents 通道的语义，只是不再挂在旧智能体命名空间上。 */
  modelProvidersSetModelGatewayEnabled: 'platform:model-providers-set-model-gateway-enabled',
  agentsGetState: 'platform:agents-get-state',
  agentsGetRuntimeSnapshot: 'platform:agents-get-runtime-snapshot',
  agentsGetChannelRuntimeSnapshot: 'platform:agents-get-channel-runtime-snapshot',
  agentsRestartChannelRuntime: 'platform:agents-restart-channel-runtime',
  agentsListToolApprovals: 'platform:agents-list-tool-approvals',
  agentsResolveToolApproval: 'platform:agents-resolve-tool-approval',
  agentsListAgents: 'platform:agents-list-agents',
  agentsCreateAgent: 'platform:agents-create-agent',
  agentsListTasks: 'platform:agents-list-tasks',
  agentsGetTaskLogs: 'platform:agents-get-task-logs',
  agentsPreviewTaskSchedule: 'platform:agents-preview-task-schedule',
  agentsListTaskPage: 'platform:agents-list-task-page',
  agentsGetTaskDeliveryAttempts: 'platform:agents-get-task-delivery-attempts',
  agentsRetryTaskDelivery: 'platform:agents-retry-task-delivery',
  agentsListTaskMutationAudits: 'platform:agents-list-task-mutation-audits',
  agentsGetTaskAutomationPolicy: 'platform:agents-get-task-automation-policy',
  agentsUpdateTaskAutomationPolicy: 'platform:agents-update-task-automation-policy',
  agentsGetTaskDeliveryReadiness: 'platform:agents-get-task-delivery-readiness',
  agentsCreateTask: 'platform:agents-create-task',
  agentsUpdateTask: 'platform:agents-update-task',
  agentsDeleteTask: 'platform:agents-delete-task',
  agentsRunTask: 'platform:agents-run-task',
  agentsCancelTaskRun: 'platform:agents-cancel-task-run',
  agentsListSessions: 'platform:agents-list-sessions',
  /** 频道设置页「选择文件夹…」：路径 → 工作区编号；没有就先登记一条（写操作，因此不在只读表里）。 */
  agentsEnsureWorkspace: 'platform:agents-ensure-workspace',
  agentsListSessionMessages: 'platform:agents-list-session-messages',
  /**
   * 过程事件账本（`agent_session_events`）的三个只读口。**没有任何写口**：
   * 事件由运行时自己落账，渲染层只读。
   *
   * 三条分开而不是合成一条带可选参数：一段 epoch 的全部事件、折起的一段（seq 区间）、
   * 这个会话有几段 epoch——三者在界面上是三次不同的需要，合成一条会让「区间没给全」
   * 和「这一段确实没有事件」变成同一个返回值。
   */
  agentsListSessionEvents: 'platform:agents-list-session-events',
  agentsListSessionEventsBySeqRange: 'platform:agents-list-session-events-by-seq-range',
  agentsListSessionEventEpochs: 'platform:agents-list-session-event-epochs',
  agentsCreateSession: 'platform:agents-create-session',
  agentsUpdateAgent: 'platform:agents-update-agent',
  agentsDeleteAgent: 'platform:agents-delete-agent',
  agentsReorderAgents: 'platform:agents-reorder-agents',
  agentsSelectAgent: 'platform:agents-select-agent',
  agentsUpdateSession: 'platform:agents-update-session',
  agentsDeleteSessions: 'platform:agents-delete-sessions',
  agentsReorderSessions: 'platform:agents-reorder-sessions',
  agentsSetSessionAgent: 'platform:agents-set-session-agent',
  agentsSetSessionWorkspace: 'platform:agents-set-session-workspace',
  agentsSetSessionWorkspaceByPath: 'platform:agents-set-session-workspace-by-path',
  agentsSwitchSessionPinState: 'platform:agents-switch-session-pin-state',
  agentsSelectSession: 'platform:agents-select-session',
  agentsClearSessionMessages: 'platform:agents-clear-session-messages',
  agentsDeleteSessionMessage: 'platform:agents-delete-session-message',
  agentsReplaceState: 'platform:agents-replace-state',
  agentsSendMessage: 'platform:agents-send-message',
  agentsCancelMessage: 'platform:agents-cancel-message',
  agentsCancelSession: 'platform:agents-cancel-session',
  agentsRefreshMcpTools: 'platform:agents-refresh-mcp-tools',
  localMcpStatus: 'platform:local-mcp-status',
  localMcpSetEnabled: 'platform:local-mcp-set-enabled',
  localMcpResetToken: 'platform:local-mcp-reset-token',
  agentsSkillsList: 'platform:agents-skills-list',
  agentsSkillsGetRuntime: 'platform:agents-skills-get-runtime',
  agentsSkillsSearch: 'platform:agents-skills-search',
  agentsSkillsInstall: 'platform:agents-skills-install',
  agentsSkillsInstallFromZip: 'platform:agents-skills-install-from-zip',
  agentsSkillsInstallFromDirectory: 'platform:agents-skills-install-from-directory',
  agentsSkillsUninstall: 'platform:agents-skills-uninstall',
  agentsSkillsToggle: 'platform:agents-skills-toggle',
  agentsSkillsReadFile: 'platform:agents-skills-read-file',
  agentsSkillsListFiles: 'platform:agents-skills-list-files',
  agentsSkillsListLocal: 'platform:agents-skills-list-local',
  agentsListProductToolPackages: 'platform:agents-list-product-tool-packages',
  agentsUpdateProductToolPackageBinding: 'platform:agents-update-product-tool-package-binding',
  agentsListProductToolCallTracePage: 'platform:agents-list-product-tool-call-trace-page',
  agentsGetProductToolCallTrace: 'platform:agents-get-product-tool-call-trace',
  agentsGetRuntimeCompatibility: 'platform:agents-get-runtime-compatibility',
  agentsProbeRuntimeCompatibility: 'platform:agents-probe-runtime-compatibility',
  agentsGetModelGatewayStatus: 'platform:agents-get-model-gateway-status',
  agentsStartModelGateway: 'platform:agents-start-model-gateway',
  agentsStopModelGateway: 'platform:agents-stop-model-gateway',
  agentsSetModelGatewayEnabled: 'platform:agents-set-model-gateway-enabled',
  agentsExecuteRuntimeCommand: 'platform:agents-execute-runtime-command',
  agentsStateChanged: 'platform:agents-state-changed',
  agentsRuntimeStateChanged: 'platform:agents-runtime-state-changed',
  agentsChannelRuntimeStateChanged: 'platform:agents-channel-runtime-state-changed',
  assistantsList: 'platform:assistants-list',
  assistantsGet: 'platform:assistants-get',
  assistantsCreate: 'platform:assistants-create',
  assistantsUpdate: 'platform:assistants-update',
  assistantsDelete: 'platform:assistants-delete',
  assistantsReorder: 'platform:assistants-reorder',
  assistantsListTopics: 'platform:assistants-list-topics',
  assistantsCreateTopic: 'platform:assistants-create-topic',
  assistantsUpdateTopic: 'platform:assistants-update-topic',
  assistantsDeleteTopic: 'platform:assistants-delete-topic',
  assistantsPinTopic: 'platform:assistants-pin-topic',
  assistantsUnpinTopic: 'platform:assistants-unpin-topic',
  assistantsListTopicMessages: 'platform:assistants-list-topic-messages',
  assistantsSetActiveNode: 'platform:assistants-set-active-node',
  assistantsRenameTopic: 'platform:assistants-rename-topic',
  assistantsCreateMessageSibling: 'platform:assistants-create-message-sibling',
  assistantsEditAndResendUserMessage: 'platform:assistants-edit-and-resend-user-message',
  assistantsClearTopicMessages: 'platform:assistants-clear-topic-messages',
  assistantsSearchTopicMessages: 'platform:assistants-search-topic-messages',
  assistantsDeleteMessage: 'platform:assistants-delete-message',
  assistantsStreamOpen: 'platform:assistants-stream-open',
  assistantsStreamAttach: 'platform:assistants-stream-attach',
  assistantsStreamAbort: 'platform:assistants-stream-abort',
  assistantsStreamGetStatus: 'platform:assistants-stream-get-status',
  assistantsLibraryListTemplates: 'platform:assistants-library-list-templates',
  assistantsLibraryGetTemplate: 'platform:assistants-library-get-template',
  assistantsLibraryInstallTemplate: 'platform:assistants-library-install-template',
  assistantsLibraryListGroups: 'platform:assistants-library-list-groups',
  assistantsLibraryCreateAssistant: 'platform:assistants-library-create-assistant',
  assistantsStreamChunk: 'platform:assistants-stream-chunk',
  assistantsStreamDone: 'platform:assistants-stream-done',
  assistantsStreamError: 'platform:assistants-stream-error',
  assistantsStreamStatusChanged: 'platform:assistants-stream-status-changed',
  webSearchListProviders: 'platform:web-search-list-providers',
  webSearchGetSettings: 'platform:web-search-get-settings',
  webSearchUpdateSettings: 'platform:web-search-update-settings',
  webSearchUpdateProvider: 'platform:web-search-update-provider',
  webSearchRevealProviderApiKey: 'platform:web-search-reveal-provider-api-key',
  webSearchCheckProvider: 'platform:web-search-check-provider',
  webSearchSearchKeywords: 'platform:web-search-search-keywords',
  webSearchFetchUrls: 'platform:web-search-fetch-urls',
  storageListCaches: 'platform:storage-list-caches',
  storageInspectCache: 'platform:storage-inspect-cache',
  storageClearCache: 'platform:storage-clear-cache',
  storageCompactCache: 'platform:storage-compact-cache',
  storageListCacheOperations: 'platform:storage-list-cache-operations',
  storageListQuarantineCopies: 'platform:storage-list-quarantine-copies',
  notificationsList: 'platform:notifications-list',
  notificationsGetUnreadState: 'platform:notifications-get-unread-state',
  notificationsMarkRead: 'platform:notifications-mark-read',
  /** 清空 = 全部未读标为已读（不是删除）。一次落盘，返回新的未读数与版本。 */
  notificationsMarkAllRead: 'platform:notifications-mark-all-read',
  /** 发送一条测试通知：走真实 submit()，用来验证「链路通不通、系统放没放行」。 */
  notificationsSendTest: 'platform:notifications-send-test',
  notificationsAcknowledge: 'platform:notifications-acknowledge',
  /** 真删除：只删已读记录（清空是标已读、单条收起是状态迁移，都不走这里）。 */
  notificationsDeleteRead: 'platform:notifications-delete-read',
  notificationsDismiss: 'platform:notifications-dismiss',
  notificationsSnooze: 'platform:notifications-snooze',
  /** 只读：主进程能查状态，但没有 API 能让系统弹一次授权框。名字不许再写 request。 */
  notificationsReadDesktopPermission: 'platform:notifications-read-desktop-permission',
  /** 事件目录投影（契约 §5.2）：带批准档位，页面不写死事件名。 */
  notificationsListEventCatalog: 'platform:notifications-list-event-catalog',
  /** 读投递设置：当前 toastEnabled + desktopEnabled + pushWired + 可用通道；不是只给写口。 */
  notificationsGetDeliverySettings: 'platform:notifications-get-delivery-settings',
  // 订阅那一层整层撤销（2026-11-04）：get/set-subscription 与 set-push-channel 三个通道删除。
  notificationsSetToastEnabled: 'platform:notifications-set-toast-enabled',
  /** 桌面开关：打开那一刻才请求系统授权。 */
  notificationsSetDesktopEnabled: 'platform:notifications-set-desktop-enabled',
  /** 情报三条「推不推手机」：读回与写入（只接受批准含 channel 的三个 id）。 */
  notificationsGetChannelEvents: 'platform:notifications-get-channel-events',
  notificationsSetChannelEvent: 'platform:notifications-set-channel-event',
  /** 读一条通知（或其所属组）的表面选择（契约 §5.5 第三层）：只读，页面用它画勾。 */
  notificationsGetSurfaceSelection: 'platform:notifications-get-surface-selection',
  /** 写同一份选择（只这一条写通道：不做批量、不做删除、不做 reset）。 */
  notificationsSetSurfaceSelection: 'platform:notifications-set-surface-selection',
  /** 读者显式点击「推送到手机」：只重投这一条记录的手机一面（契约 §16.3.4）。 */
  notificationsRedeliverPush: 'platform:notifications-redeliver-push',
  /** 单向事件：记录有变化（投递/标读/撤销/稍后/清理）由 Main 推给所有窗口，载荷是递增版本号。 */
  notificationsChanged: 'platform:notifications-changed',
  /** 应用内投递（横幅 / 弹窗）：事件带那条记录的键与参数，渲染层自己解析句子。 */
  notificationsDelivered: 'platform:notifications-delivered',
  jobsGetRun: 'platform:jobs-get-run',
  jobsListRunPage: 'platform:jobs-list-run-page',
  /** 只读：`jobRuntime.listSchedules()` 的平台投影（无 payload/密钥/路径/写入口）。 */
  jobsListSchedules: 'platform:jobs-list-schedules',
  eventBusGetDiagnostics: 'platform:event-bus-get-diagnostics',
  /** workspace：主窗/面板宿主共用的受控入口（Main 校验 sender 主 frame + 实例权限 + epoch/revision）。 */
  workspaceGetHostContext: 'platform:workspace-get-host-context',
  workspaceGetSnapshot: 'platform:workspace-get-snapshot',
  workspaceCommand: 'platform:workspace-command',
  workspaceHostLifecycle: 'platform:workspace-host-lifecycle',
  /**
   * P2-03：`.tabs.*` 受控入口（一级菜单页 Tab runtime）。与面板命令同一准入姿态：
   * Main 从 `event.sender` + 窗口 registry 推导身份，renderer 参数里没有 token/owner capability。
   * Tab 的**事件**复用下方既有 `workspaceEvent` 通道（因此不新增事件词汇，白名单契约不动）。
   */
  workspaceTabsGetSnapshot: 'platform:workspace-tabs-get-snapshot',
  workspaceTabsCommand: 'platform:workspace-tabs-command',
  workspaceTabsHostLifecycle: 'platform:workspace-tabs-host-lifecycle',
  /** Main → renderer 的定向布局事件（含真实 layoutRevision）。 */
  workspaceEvent: 'platform:workspace-event',
  /**
   * 旁路（AI 直连页）：把 DSH 自己的 web 界面嵌进主窗的一块矩形。
   *
   * 五条只服务这一页，且**不 attach 就不起进程**（「不点它 → 与今天完全一样」的可逆判据）。
   * 地址与一次性 token 只在主进程内存里，`status` 不回传 url。
   */
  bypassEmbedAttach: 'platform:bypass-embed-attach',
  bypassEmbedSetBounds: 'platform:bypass-embed-set-bounds',
  bypassEmbedDetach: 'platform:bypass-embed-detach',
  bypassEmbedRetry: 'platform:bypass-embed-retry',
  bypassEmbedStatus: 'platform:bypass-embed-status',
  bypassEmbedFocus: 'platform:bypass-embed-focus',
  /** 殿里「生成帖子」按钮：从新闻库捞一条素材，走群任务运行时让巳蛇那条线出一帖（2026-12-13）。 */
  bypassEmbedPostGeneration: 'platform:bypass-embed-post-generation',
  /** 花名册（DSH 角色）：列出现状 / 预览重置代价 / 重置单只 / 应用清单差异。 */
  bypassRolesList: 'platform:bypass-roles-list',
  bypassRolesApply: 'platform:bypass-roles-apply',
  /** 用代码里的清单重写角色配置文件：不删 bot、不删会话（2026-12-11 用户要求的出路）。 */
  bypassRolesRebuildConfig: 'platform:bypass-roles-rebuild-config',
  /** 通用 product IPC 分发：payload 为 (productId, method, data?) */
  productIpcInvoke: 'platform:product-ipc-invoke',
  /** 通用 product IPC 事件：payload 为 { productId, event, data } */
  productIpcEvent: 'platform:product-ipc-event'
} as const

export type IpcChannel = (typeof IpcChannels)[keyof typeof IpcChannels]

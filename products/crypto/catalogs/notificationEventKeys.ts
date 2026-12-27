import {
  notificationEventBodyKey,
  notificationEventReasonKey,
  notificationEventTitleKey
} from '@platform/notifications/contracts/platformNotificationEvents'

/**
 * 情报模块通知事件的文案键：**全部由事件 id 机械生成**，调用点不手拼。
 *
 * 标题/正文/理由直接用平台那三个生成函数（`notification.event.<id>.<part>`），
 * 这样事件改名时键跟着变、文案门禁（`notificationEventCopyGate`）能把缺口点名到事件和语言。
 *
 * 动作标签（v2.58）：**产品动作的键也住在产品表里**，形如
 * `notification.action.<productId>.<actionId>`——与平台同一条解析链路，只是表不同。
 * 平台动作（如「去设置」）仍用平台闭集键。
 */
export {
  notificationEventBodyKey,
  notificationEventReasonKey,
  notificationEventTitleKey
} from '@platform/notifications/contracts/platformNotificationEvents'

/**
 * 产品动作的文案键（v2.58）：`notification.action.<productId>.<actionId>`。
 *
 * 前缀与平台动作同一族（`notification.action.`），但**表**是产品那张——解析走
 * `NotificationCopyRef.scope: 'product'`，切语言后历史记录的按钮文案跟着变。
 */
export function productNotificationActionKey(productId: string, actionId: string): string {
  return `notification.action.${productId}.${actionId}`
}

/** 「打开日报」：日报生成失败那条通知的唯一动作。 */
export const OPEN_BRIEFING_ACTION_KEY = productNotificationActionKey('market-intelligence', 'open-briefing')

/**
 * 「知道了」：分析失败那条通知的动作。运行记录是审计页、不设入口（用户 2026-11-11），
 * 所以这条通知只报事——按一下确认收到，不把人送到任何一屏。
 */
export const ACKNOWLEDGE_ACTION_KEY = productNotificationActionKey('market-intelligence', 'acknowledge')

/**
 * 「打开舆情」：新抓到舆情那条通知的唯一动作。
 *
 * 这一版**只到舆情页、不定位到具体某条**（壳层的通知跳转今天只认产品页与设置分区，产品实体
 * 定位能力还没落）。所以标签只能写「打开舆情」——写「查看这条」而点完不定位，就是撒谎。
 */
export const OPEN_SENTIMENT_ACTION_KEY = productNotificationActionKey('market-intelligence', 'open-sentiment')
/**
 * 「看原帖」：博主帖高增速提醒在帖子有合法 https 原帖链接时携带的唯一外链动作（r55 §8.3.7）。
 * 产品作用域动作键，随界面语言解析；动作与 URL 由通知提交请求携带，不在事件声明/批准档里。
 */
export const OPEN_BLOGGER_POST_ACTION_KEY = productNotificationActionKey('market-intelligence', 'open-blogger-post')

/** 分析失败通知的动作标签（只在「分析没跑成」那条上用）。 */
export const ANALYSIS_RETRY_ACTION_KEY = productNotificationActionKey('market-intelligence', 'retry-analysis')
export const ANALYSIS_TIMELINE_ACTION_KEY = productNotificationActionKey('market-intelligence', 'view-timeline')
/** 传输层没连上：检查的是「连接」。 */
export const ANALYSIS_CHECK_MODEL_ACTION_KEY = productNotificationActionKey('market-intelligence', 'check-model')
/**
 * 供应商答了但拒绝（4xx）/ 启动时没选出模型：要检查的是**模型设置**，不是网络。
 * 与上面那个键分开：「检查模型连接」用在 401 上，等于让读者去查一个没问题的地方。
 */
export const ANALYSIS_CHECK_MODEL_SETTINGS_ACTION_KEY = productNotificationActionKey('market-intelligence', 'check-model-settings')

/**
 * 事件下的任意一段文案键：`notification.event.<id>.<path>`（如 `country.US`、`indicator.cpi`）。
 *
 * 与其余几个生成函数同源：手写全串会在事件改名时静默失效，而这类键数量多、最容易手写。
 */
export function notificationEventNamedKey(eventTypeId: string, path: string): string {
  return `notification.event.${eventTypeId}.${path}`
}

/**
 * 标题变体的键：`notification.event.<id>.headline.<variant>`。
 *
 * 与标题/正文/理由同一套前缀、同一个生成地：事件改名时四句「加剧」标题跟着变，
 * 不会因为手写全串而静默解析不到、悄悄降级成兜底句。
 */
export function notificationEventHeadlineKey(eventTypeId: string, variant: string): string {
  return `notification.event.${eventTypeId}.headline.${variant}`
}

/** 一条事件有正文时用的键；带变体时是 `.body.<variant>`。 */
export function notificationEventVariantKey(eventTypeId: string, variant: string): string {
  return notificationEventBodyKey(eventTypeId, variant)
}

/** 本模块的通知事件 id：与 `notification-event-ownership.md`、批准表逐字一致。 */
/**
 * 平台分析事件的 id —— 本产品是它们的生产者，所以 id 从这里取，别处不再写一遍字面量。
 *
 * 与批准表逐字一致；生产者门禁只认这一处和平台声明表，写在别处它认不出「有没有人真的在发」。
 */
export const ANALYSIS_NOTIFICATION_EVENT_IDS = Object.freeze({
  manualFailed: 'platform.analysis.manual-failed',
  repeatedFailure: 'platform.analysis.repeated-failure',
  attemptAbandoned: 'platform.analysis.attempt-abandoned',
  recovered: 'platform.analysis.recovered'
})

export const MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS = Object.freeze({
  briefingFailed: 'market-intelligence.briefing.failed',
  briefingReady: 'market-intelligence.briefing.ready',
  signalTriggered: 'market-intelligence.signal.triggered',
  macroEventLanded: 'market-intelligence.macro.event-landed',
  calendarEventUpcoming: 'market-intelligence.calendar.event-upcoming',
  /** 发布解读出稿（用户 2026-12-11）：手机上此前只有发布前播报，解读永远到不了读者。 */
  calendarInterpretation: 'market-intelligence.calendar.interpretation',
  /** 网上补到「值」（共识/实际/前值）：用户 2026-12-11 定为要推的。 */
  calendarValueFilled: 'market-intelligence.calendar.value-filled',
  /** 市场日历（0xRouter 那条腿）一次刷新没成功。手动与自动同一条，读者要的是「这次没刷成」。 */
  calendarRefreshFailed: 'market-intelligence.calendar.refresh-failed',
  /**
   * 市场状态：一条腿读不到、后来又恢复（判据 `45d7bc9a4`）。
   *
   * 只批 `center`（产品经理 2026-11-30 签）：它说的是「我们没读到这条腿」，不是市场出了事；
   * 手机档留给「出了份分析」和「要你动手」两类。正文按 `gap`（那一刻没交易）/ `failed`（这次读取
   * 失败）/ `recovered`（读数回来了）分三条——原因不同，读者要做的事也不同，参数化会把文案挪进代码。
   */
  marketStateLegStatus: 'market-intelligence.market-state.leg-status',
  /**
   * 市场状态：**环境档变了**（用户 2026-12-13 放行；需求稿 183 / 技术方案 184）。
   *
   * 只在确认拍报：T 拍变化只落 pending 不发，T+1 拍仍是新档才发。事件 id 全仓只有这一个写法
   * （带 `-d`），批准表按 id 精确匹配——拼成 `regime-change` 就是「声明了但从没批过」。
   */
  marketStateRegimeChanged: 'market-intelligence.market-state.regime-changed',
  /**
   * 一条非低重要性的舆情刚入库（R40，用户 2026-11-18）：**只发桌面，不进中心、不进手机**。
   * 旧的手机「舆情提醒」已随评分侧推送链整条退役（2026-12-13），舆情只剩这一条到达提醒。
   */
  newsItemArrived: 'market-intelligence.news.item-arrived',
  /** N12：信号唤起的那次分析出结论了（只在这一条路径发）。 */
  analysisConclusion: 'market-intelligence.analysis.conclusion',
  /**
   * 热点榜每轮采集成功后，本轮新上榜的话题整批推一条（用户 2026-12-24：
   * 「以后有新的热点，抓到，给我一批都推到手机上」）。只等青尾 `market-info` 第一问
   * （有市场信息才推），不等其余分类问/解读/worthy/lead；同一 slug 终身只推一次；
   * 只推手机与中心留痕，不穿免打扰。
   */
  squareHotTopicsNewTopics: 'market-intelligence.square-hot-topics.new-topics',
  /**
   * 每日「申猴情报摘要」（r57 P1，2026-12-25；用户已批准 r57 可见改动）：
   * 每天 20:00（读者设置时区）把过去 24 小时的要闻/热点/博主观点收口成一条通知
   * （中心 + 手机；无动作、无链接；不穿免打扰；按读者时区日期幂等）。无内容不发。
   */
  monkeyDailyDigest: 'market-intelligence.monkey.daily-digest',
  /**
   * 博主帖浏览增速达门槛（r55 §8.3.4，2026-12-25 产品定稿）：
   * 只推手机 + 中心留痕（不穿免打扰、无动作无链接、按 postId 终身一次）；阈值由情报能力按年龄分档判定。
   */
  xBloggersHighGrowth: 'market-intelligence.x-bloggers.high-growth',
  /** 「测试群能力」跑完一句话（用户 2026-12-13）：自测结果推手机。 */
  /**
   * 「生成帖子」这条新线的结果（用户 2026-12-13：推送这条要标成测试）。
   *
   * 一次生成只推一条；标题不带任何测试标记（2026-12-13 起它是标准流程，不是测试链路）。
   * 这条线只生成、不真发，所以「生成完成」就是它的推送时刻。失败必推；拒稿属于结论
   * （`已结论：不继续 · 理由`），不算失败也不重派。不穿免打扰。
   */
  postGenerationResult: 'market-intelligence.post-generation.result',
  /**
   * 高分素材/观点候选推手机（用户 2026-12-27 07:5x「巳蛇这里，如果发现了高分素材或者观点，请推送到我手机上」；
   * PRD v75 §2.55/A136、架构 §9.48.3）：首次初读 accept 入池且 fresh 总分 ≥85 时推一次；
   * 正文两变体 material / view 写明池别；只推中心 + 手机、不穿免打扰；
   * 去重键 `candidate-high-score:{candidateId}`（同候选只推一次）。
   */
  candidateHighScore: 'market-intelligence.we-media.candidate-high-score',
  /**
   * 分析没跑成（2026-11-17 用户「失败了，怎么不报应用内通知出来」）。
   *
   * 手动与自动共用一个事件、**只有 `center` 一档**：手动失败读者在等，自动失败只报链路级
   * （连续 3 次或 2 小时零成功），两种都不该弹桌面或手机。去重键由提交侧拼：
   * 手动 `analysis-failed:manual:{runId}`、自动 `analysis-failed:{triggerKey}:{failureCode}:{bucket30m}`，
   * 见 `product.manifest.ts` 的同名声明。
   */
  analysisFailed: 'market-intelligence.analysis.failed',
  sourceConsecutiveFailed: 'market-intelligence.source.consecutive-failed',
  sourceStale: 'market-intelligence.source.stale',
  /**
   * 供应商把这个品种列为「不受支持」（套餐不含 / 品种下架）：永久状态，重试不会恢复。
   * 与 `consecutive-failed` 分开，因为动作不同——续费或换源，不是查密钥（用户 2026-11-16
   * 「出现这种情况，还要通知出来」）。
   */
  sourceSymbolRefused: 'market-intelligence.source.symbol-not-supported',
  timezoneInvalid: 'market-intelligence.timezone.invalid',
  /**
   * R42（用户 2026-11-18）：ETF / 稳定币的读数变了——只应用内（`center` + `popup`）。
   * 判据是**数字**，不是「刷新返回 updated」：主备源切换那一轮数没变，不弹。
   */
  capitalFlowEtfUpdated: 'market-intelligence.capital-flow.etf-updated',
  capitalFlowStablecoinUpdated: 'market-intelligence.capital-flow.stablecoin-updated',
  /** 事件交易（辰龙）五类通知（技术契约 §5 / §10.3，2026-12-24 晚定）：各自独立开关、默认开。 */
  eventTradeScheduledConclusion: 'market-intelligence.event-trade.scheduled-conclusion',
  eventTradeSuddenConclusion: 'market-intelligence.event-trade.sudden-conclusion',
  eventTradeStopTriggered: 'market-intelligence.event-trade.stop-triggered',
  eventTradeWaitTriggered: 'market-intelligence.event-trade.wait-triggered',
  eventTradeExpiryReview: 'market-intelligence.event-trade.expiry-review',
  /** 酉鸡 · 跨资产策略师（2026-12-26）：08:00 开盘定调；独立事件、默认开、可单独关。 */
  marketOpenVerdictReady: 'market-intelligence.market-open.verdict.ready',
  /** 酉鸡「判断失效」（2026-12-26）：一条判断（记录+版本+标的+24h）至多一条；独立开关。 */
  marketOpenVerdictInvalidated: 'market-intelligence.market-open.verdict.invalidated',
  /** 酉鸡「盘中异动」（2026-12-26）：复判成功才推一条；独立开关、不复用开盘定调/判断失效。 */
  marketOpenIntradayAlert: 'market-intelligence.market-open.intraday.alert'
})

/**
 * 来源两条报警的**根源—从属**（2026-12-12 报警即状态）：连续失败压「停更」的上送，
 * 报警列表两条都留。只压手机/桌面，不压记录；根源清掉后从属自动恢复上送。
 *
 * `sameVar` 必须与两条事件的去重键模板里的变量同名——身份是 `sourceId`，不是显示名。
 * 装配期注册一次（重复登记按第一次生效）。
 */
export const SOURCE_ALARM_CASCADE_PAIRS = Object.freeze([{
  rootEventTypeId: MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS.sourceConsecutiveFailed,
  childEventTypeId: MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS.sourceStale,
  sameVar: 'sourceId'
}] as const)

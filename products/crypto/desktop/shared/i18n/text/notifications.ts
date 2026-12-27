import type { NotificationCopyTableSet } from '@platform/notifications/contracts/notificationCopyPort'

import { indicatorNames } from '@capabilities/event-watch/browser'
import { calendarNotificationCopy, macroEventNotificationSentences } from '@capabilities/event-watch/browser'
import {
  etfFlowNotificationSentences,
  capitalFlowNotificationCopy,
  type EtfFlowNotificationVariant
} from '@capabilities/funds-ledger/browser'
import {
  fundingSignFlipNotificationSentences,
  openInterestNotificationSentences,
  type FundingSignFlipNotificationVariant,
  type OpenInterestNotificationVariant
} from '@capabilities/derivatives/browser'
import { newsArrivalTemplates } from '@capabilities/intelligence'
import { postGenerationResultCopy } from '@capabilities/we-media'
import { marketStateNotificationCopy } from '@capabilities/market-watch/browser'
import { sourceSymbolRefusedNotificationCopy } from '@capabilities/market-watch/browser'
import { briefingNotificationCopy } from '@capabilities/briefing/browser'
import { sourceNotificationCopy } from '@capabilities/data-sources/browser'
import type { SignalNotificationLanguageSheet } from '@platform/notifications/contracts/signalNotificationSentence'
import {
  ACKNOWLEDGE_ACTION_KEY,
  ANALYSIS_CHECK_MODEL_ACTION_KEY,
  ANALYSIS_CHECK_MODEL_SETTINGS_ACTION_KEY,
  ANALYSIS_RETRY_ACTION_KEY,
  ANALYSIS_TIMELINE_ACTION_KEY,
  MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS as IDS,
  OPEN_BLOGGER_POST_ACTION_KEY,
  OPEN_SENTIMENT_ACTION_KEY,
  notificationEventBodyKey,
  notificationEventNamedKey,
  notificationEventHeadlineKey,
  notificationEventReasonKey,
  notificationEventTitleKey,
  notificationEventVariantKey
} from '../../../../catalogs/notificationEventKeys'

/**
 * 情报模块 8 条通知事件的文案（中英各一份）。完成类只有「日报已完成」一条，且默认不勾。
 *
 * 键全部由事件 id 机械生成（`catalogs/notificationEventKeys.ts`），这里只给句子，不另起一套键：
 * 事件改名时句子跟着改，键不会落空。正文变体名与声明里的 `bodyKeyByVariant` 逐字对应。
 *
 * 参数只有来源两条用：`{sourceName}`（来源的显示名）与 `{failures}`（连续失败次数）。
 * 缺参不会被印成 `{sourceName}` 这种原文——文案端口解析不出会回退兜底句（契约 §3.3）。
 */
export type MarketIntelligenceNotificationCopy = NotificationCopyTableSet

type SignalNotificationVariant =
  | EtfFlowNotificationVariant
  | OpenInterestNotificationVariant
  | FundingSignFlipNotificationVariant

function signalNotificationSheets(language: 'zh-CN' | 'en-US'): SignalNotificationLanguageSheet<SignalNotificationVariant> {
  const etf = etfFlowNotificationSentences[language]
  const openInterest = openInterestNotificationSentences[language]
  const funding = fundingSignFlipNotificationSentences[language]
  return Object.freeze({
    title: etf.title,
    headline: Object.freeze({ ...etf.headline, ...openInterest.headline, ...funding.headline }),
    body: Object.freeze({ ...etf.body, ...openInterest.body, ...funding.body }),
    reason: etf.reason
  })
}

const signalNotificationSentences = Object.freeze({
  'zh-CN': signalNotificationSheets('zh-CN'),
  'en-US': signalNotificationSheets('en-US')
})

const TITLE = notificationEventTitleKey

/** 两种语言各一个别名：表里每一行都短，读起来像一句话而不是一条寻址。 */
const zh = {
  signal: signalNotificationSentences['zh-CN'],
  macro: macroEventNotificationSentences['zh-CN'],
  arrival: newsArrivalTemplates['zh-CN']
}
const en = {
  signal: signalNotificationSentences['en-US'],
  macro: macroEventNotificationSentences['en-US'],
  arrival: newsArrivalTemplates['en-US']
}
const BODY = notificationEventBodyKey
const REASON = notificationEventReasonKey

export const marketIntelligenceNotificationCopy: MarketIntelligenceNotificationCopy = Object.freeze({
  'zh-CN': Object.freeze({
    ...briefingNotificationCopy['zh-CN'],
    ...sourceNotificationCopy['zh-CN'],
    ...sourceSymbolRefusedNotificationCopy['zh-CN'],
    // 产品动作的标签（v2.58）：与正文同一条解析链路。句子与搬家前逐字相同。
    // R40：这一版**只到舆情页、不定位到某一条**，所以只能写「打开舆情」——写「查看这条」就是撒谎。
    [OPEN_SENTIMENT_ACTION_KEY]: '打开舆情',
    // r55 §8.3.7：博主帖高增速提醒的外链动作（帖子有合法 https 原帖链接时才由提交方携带）。
    [OPEN_BLOGGER_POST_ACTION_KEY]: '看原帖',
    [ACKNOWLEDGE_ACTION_KEY]: '知道了',
    [ANALYSIS_RETRY_ACTION_KEY]: '重试',
    [ANALYSIS_TIMELINE_ACTION_KEY]: '查看时间轴',
    [ANALYSIS_CHECK_MODEL_ACTION_KEY]: '检查模型连接',
    [ANALYSIS_CHECK_MODEL_SETTINGS_ACTION_KEY]: '检查模型设置',
    // 句子与源头拼成品**共用同一份字符串**（各能力 `notificationSentences`）：
    // 标题以资产名开头；正文四个变体是规则 × 档位，模板里不写任何阈值。
    // 这几条只服务已经落库的旧记录——新记录存的是成品，平台不再读这张表。
    [TITLE(IDS.signalTriggered)]: zh.signal.title,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'etfOutflow')]: zh.signal.headline.etfOutflow,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'oiDrop')]: zh.signal.headline.oiDrop,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'etfOutflowAggravated')]: zh.signal.headline.etfOutflowAggravated,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'etfInflow')]: zh.signal.headline.etfInflow,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'etfInflowAggravated')]: zh.signal.headline.etfInflowAggravated,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'oiDropAggravated')]: zh.signal.headline.oiDropAggravated,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'oiLong')]: zh.signal.headline.oiLong,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'oiLongAggravated')]: zh.signal.headline.oiLongAggravated,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'oiShort')]: zh.signal.headline.oiShort,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'oiShortAggravated')]: zh.signal.headline.oiShortAggravated,
    [notificationEventVariantKey(IDS.signalTriggered, 'etfOutflow')]: zh.signal.body.etfOutflow,
    [notificationEventVariantKey(IDS.signalTriggered, 'etfOutflowAggravated')]: zh.signal.body.etfOutflowAggravated,
    [notificationEventVariantKey(IDS.signalTriggered, 'etfInflow')]: zh.signal.body.etfInflow,
    [notificationEventVariantKey(IDS.signalTriggered, 'etfInflowAggravated')]: zh.signal.body.etfInflowAggravated,
    [notificationEventVariantKey(IDS.signalTriggered, 'oiDrop')]: zh.signal.body.oiDrop,
    [notificationEventVariantKey(IDS.signalTriggered, 'oiDropAggravated')]: zh.signal.body.oiDropAggravated,
    [notificationEventVariantKey(IDS.signalTriggered, 'oiLong')]: zh.signal.body.oiLong,
    [notificationEventVariantKey(IDS.signalTriggered, 'oiLongAggravated')]: zh.signal.body.oiLongAggravated,
    [notificationEventVariantKey(IDS.signalTriggered, 'oiShort')]: zh.signal.body.oiShort,
    [notificationEventVariantKey(IDS.signalTriggered, 'oiShortAggravated')]: zh.signal.body.oiShortAggravated,
    [REASON(IDS.signalTriggered)]: zh.signal.reason,
    // 市场状态两条通知的句子归能力包 i18n（`capabilities/market-watch/i18n/marketStateNotificationCopy.ts`）。
    ...marketStateNotificationCopy['zh-CN'],
    // 日历通知事件文案归能力 i18n（`capabilities/event-watch/i18n/calendarNotificationCopy.ts`）。
    ...calendarNotificationCopy['zh-CN'],
    // 资金面读数变化两条通知的句子归能力 i18n（`capabilities/funds-ledger/i18n/capitalFlowNotificationCopy.ts`）。
    ...capitalFlowNotificationCopy['zh-CN'],

    // 与源头拼成品**共用同一份字符串**（`contracts/macroEventNotificationSentences.ts`）；
    // 这几条只服务已落库的旧记录——新记录存的是成品，平台不再读这张表。
    // N10 舆情：标题【强度】+ 原文标题、正文来源、理由是一句事实（不含任何动作指令）。
    // 日历事件的开始前提醒：实际发出的句子在源头按「哪一条事件 + 读者时区的时刻 +
    // 还剩多少分钟」拼好（`renderCalendarReminderSentence`），这里必须也有三格——声明指着的
    // 键一旦空缺，界面上印的就是键名，而且不会报错。三句都不含动作指令（手机推送不许带）。

    [TITLE(IDS.macroEventLanded)]: zh.macro.title,
    [notificationEventNamedKey(IDS.macroEventLanded, 'direction.above')]: zh.macro.direction.above,
    [notificationEventNamedKey(IDS.macroEventLanded, 'direction.below')]: zh.macro.direction.below,
    [notificationEventNamedKey(IDS.macroEventLanded, 'direction.matched')]: zh.macro.direction.matched,
    // 指标名一张表：已注册按标识、自由文本按源站标题；表外就用原文（通知里拼的是字面量）。
    ...Object.fromEntries(
      Object.entries(indicatorNames).map(([id, name]) => [
        notificationEventNamedKey(IDS.macroEventLanded, `indicator.${id}`),
        name.zh
      ])
    ),

    [notificationEventNamedKey(IDS.macroEventLanded, 'country.US')]: zh.macro.country.US,
    [notificationEventVariantKey(IDS.macroEventLanded, 'values')]: zh.macro.body.values,
    [notificationEventVariantKey(IDS.macroEventLanded, 'noPrevious')]: zh.macro.body.noPrevious,
    [notificationEventVariantKey(IDS.macroEventLanded, 'noForecast')]: zh.macro.body.noForecast,
    [notificationEventVariantKey(IDS.macroEventLanded, 'matched')]: zh.macro.body.matched,
    [notificationEventNamedKey(IDS.macroEventLanded, 'periodicity.yoy')]: zh.macro.periodicity.yoy,
    [notificationEventNamedKey(IDS.macroEventLanded, 'periodicity.mom')]: zh.macro.periodicity.mom,
    [REASON(IDS.macroEventLanded)]: zh.macro.reason,

    // 「生成帖子」（用户 2026-12-13 定为标准流程，不再是测试链路）：
    // 标题不带任何测试标记；正文一律由业务线拼好（成功＝「结论：…」+帖子本身，失败＝卡在谁第几棒），
    // 这一格只原样承接。中性的「结果」二字同时覆盖成功与失败。
    [TITLE(IDS.postGenerationResult)]: postGenerationResultCopy['zh-CN'].title,
    [BODY(IDS.postGenerationResult)]: postGenerationResultCopy['zh-CN'].body,
    [REASON(IDS.postGenerationResult)]: postGenerationResultCopy['zh-CN'].reason,

    // 高分素材/观点候选（用户 2026-12-27 07:5x「发现了高分素材或者观点，请推送到我手机上」；
    // PRD v75 §2.55/A136、架构 §9.48.3）：两条正文变体写明池别，参数 {score}/{headline}/{source}/{why}
    // 都由提交方取自真实记录，缺任一则不推、不编造；不露内部 id、不写完整长文。
    [TITLE(IDS.candidateHighScore)]: '🐍 巳蛇 · 高分候选',
    [notificationEventVariantKey(IDS.candidateHighScore, 'material')]: '候选素材，总分 {score} 分。\n{headline}\n来源：{source}\n为什么：{why}',
    [notificationEventVariantKey(IDS.candidateHighScore, 'view')]: '候选观点，总分 {score} 分。\n{headline}\n来源：{source}\n为什么：{why}',
    [REASON(IDS.candidateHighScore)]: '巳蛇初评收下并达到高分线的候选。',

    // N12：信号唤起的那次分析出结论。正文由源头拼成品（结论一句 + 半句理由），这张表只是旧记录的回退句。
    [TITLE(IDS.analysisConclusion)]: '分析结论',
    [BODY(IDS.analysisConclusion)]: '这次分析的结论已经出来了。',
    // 2026-12-13 用户：不要告诉读者他订阅了什么。这格只作老记录的回退句，说清「从哪来」就够。
    [REASON(IDS.analysisConclusion)]: '这条提醒来自你正在等的这次分析。',
    [TITLE(IDS.analysisFailed)]: '分析没能生成',
    // 连接类单独一句：不许写成「解读失败/读不懂」——读者会以为是我们读不懂新闻，实际是没连上。
    [notificationEventVariantKey(IDS.analysisFailed, 'connection')]: '这次没有连上模型服务，所以没有得出解读。检查模型配置或网络后可以重试。',
    [BODY(IDS.analysisFailed)]: '这次分析没有完成，时间轴里能看到失败与重试。',
    [REASON(IDS.analysisFailed)]: '分析失败了，而你在等它的结果。',
    // R40：非低重要性舆情进桌面。正文与标题由源头拼成品（来源 · 标题 / 偏向 · 时间），
    // 这张表是给「没有成品句」的读取路径与历史记录用的回退句。
    [TITLE(IDS.newsItemArrived)]: zh.arrival.title,
    [BODY(IDS.newsItemArrived)]: zh.arrival.body,
    [REASON(IDS.newsItemArrived)]: zh.arrival.reason,
    // 热点榜新上榜整批推手机（用户 2026-12-24；产品终稿 r53 03 §十七）：
    // 标题带条数、正文逐行由能力侧拼成品（`renderSquareHotTopicsNewBatch`），这一格是模板/回退。
    [TITLE(IDS.squareHotTopicsNewTopics)]: '🐵 申猴 · 新上榜热点 {count} 条',
    [BODY(IDS.squareHotTopicsNewTopics)]: '{items}',
    [REASON(IDS.squareHotTopicsNewTopics)]: '这一轮热点榜有新上榜的话题，推给你看看。',
    // 每日「申猴情报摘要」（r57 P1，用户 2026-12-25 批准 r57 可见改动）：
    // 成品句由能力侧拼好经 `rendered` 覆盖，这一格是模板/回退。
    [TITLE(IDS.monkeyDailyDigest)]: '🐵 申猴 · 今日情报摘要',
    [BODY(IDS.monkeyDailyDigest)]: '{sections}',
    [REASON(IDS.monkeyDailyDigest)]: '这是今天申猴情报的小结。',
    // 博主帖浏览增速提醒（r55 §8.3.4，2026-12-25 产品定稿）：只推手机+中心，无动作无链接。
    [TITLE(IDS.xBloggersHighGrowth)]: '🐵 申猴 · 博主帖浏览增速提醒',
    [BODY(IDS.xBloggersHighGrowth)]: '一位博主的帖子浏览增速约 {n} 次/小时',
    [REASON(IDS.xBloggersHighGrowth)]: '有一条博主帖的浏览增速达到了推送门槛。',
    // 事件交易（辰龙）五类通知（技术契约 §5 / §10.3，2026-12-24 晚定）。
    // 只用已本地化的参数（eventName / instrument / directionProbability / conditionIndex），
    // 不把 action / confidence / outcome 这类原始枚举直接印给读者。
    [TITLE(IDS.eventTradeScheduledConclusion)]: '🐉 辰龙 · 交易建议 · {eventName}',
    [BODY(IDS.eventTradeScheduledConclusion)]: '{instrument} · 方向概率 {directionProbability}%。纸面建议，不是你的账户；含动作、止损与到期。',
    [REASON(IDS.eventTradeScheduledConclusion)]: '你打开了辰龙事件交易的日程结论提醒。',
    [TITLE(IDS.eventTradeSuddenConclusion)]: '🐉 辰龙 · 突发交易建议 · {eventName}',
    [BODY(IDS.eventTradeSuddenConclusion)]: '{instrument} · 方向概率 {directionProbability}%。纸面建议，不是你的账户；含动作、止损与到期。',
    [REASON(IDS.eventTradeSuddenConclusion)]: '你打开了辰龙事件交易的突发结论提醒。',
    [TITLE(IDS.eventTradeStopTriggered)]: '🐉 辰龙 · 止损触发 · {eventName}',
    [BODY(IDS.eventTradeStopTriggered)]: '{instrument} 触发了止损条件（第 {conditionIndex} 条）；这条建议已经止损平仓。',
    [REASON(IDS.eventTradeStopTriggered)]: '你打开了辰龙事件交易的止损提醒。',
    [TITLE(IDS.eventTradeWaitTriggered)]: '🐉 辰龙 · 等确认已触发 · {eventName}',
    [BODY(IDS.eventTradeWaitTriggered)]: '{instrument} 的等待条件满足了，已经按预写方案开仓，窗口从现在起算 60 分钟。',
    [REASON(IDS.eventTradeWaitTriggered)]: '你打开了辰龙事件交易的等确认提醒。',
    [TITLE(IDS.eventTradeExpiryReview)]: '🐉 辰龙 · 到期复盘 · {eventName}',
    [BODY(IDS.eventTradeExpiryReview)]: '{instrument} 的窗口已经走完，复盘已出；含结果与不足。',
    [REASON(IDS.eventTradeExpiryReview)]: '你打开了辰龙事件交易的到期复盘提醒。',
    // 酉鸡（跨资产策略师，2026-12-26）：08:00 开盘定调。成品句由 market-open 侧 rendered 覆盖（含日期/迟到/手动版/每只标的块），这三格是模板/回退。
    [TITLE(IDS.marketOpenVerdictReady)]: '🐔 酉鸡 · 开盘定调',
    [BODY(IDS.marketOpenVerdictReady)]: '今天的开盘定调已发布。',
    [REASON(IDS.marketOpenVerdictReady)]: '你打开了酉鸡开盘定调提醒。',
    // 酉鸡：判断失效 / 盘中异动（2026-12-26）。成品句由 market-open 侧 rendered 覆盖，这里三格是模板/回退。
    [TITLE(IDS.marketOpenVerdictInvalidated)]: '🐔 酉鸡 · 判断失效',
    [BODY(IDS.marketOpenVerdictInvalidated)]: '一条 24 小时判断已不算数。',
    [REASON(IDS.marketOpenVerdictInvalidated)]: '你打开了酉鸡判断失效提醒。',
    [TITLE(IDS.marketOpenIntradayAlert)]: '🐔 酉鸡 · 盘中异动',
    [BODY(IDS.marketOpenIntradayAlert)]: '盘中出现了需要复判的异动。',
    [REASON(IDS.marketOpenIntradayAlert)]: '你打开了酉鸡盘中异动提醒。',
    // 分析额度那条正文里的线名：句子属于产品自己的分析线，平台文案表里不再寄存（v2.59）。
    'notification.analysis-line.market-intelligence.event': '行情变动分析',
    'notification.analysis-line.market-intelligence.calendar': '日历事件分析',

    // R42：资金面读数变了。成品句由源头拼（改数那条要同时给旧值与新值），这里是回退句。
  }),
  'en-US': Object.freeze({
    ...briefingNotificationCopy['en-US'],
    ...sourceNotificationCopy['en-US'],
    ...sourceSymbolRefusedNotificationCopy['en-US'],
    [OPEN_SENTIMENT_ACTION_KEY]: 'Open news',
    [OPEN_BLOGGER_POST_ACTION_KEY]: 'View post',
    [ACKNOWLEDGE_ACTION_KEY]: 'Got it',
    [ANALYSIS_RETRY_ACTION_KEY]: 'Retry',
    [ANALYSIS_TIMELINE_ACTION_KEY]: 'View timeline',
    [ANALYSIS_CHECK_MODEL_ACTION_KEY]: 'Check model connection',
    [ANALYSIS_CHECK_MODEL_SETTINGS_ACTION_KEY]: 'Check model settings',
    [TITLE(IDS.signalTriggered)]: en.signal.title,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'etfOutflow')]: en.signal.headline.etfOutflow,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'oiDrop')]: en.signal.headline.oiDrop,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'etfOutflowAggravated')]: en.signal.headline.etfOutflowAggravated,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'etfInflow')]: en.signal.headline.etfInflow,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'etfInflowAggravated')]: en.signal.headline.etfInflowAggravated,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'oiDropAggravated')]: en.signal.headline.oiDropAggravated,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'oiLong')]: en.signal.headline.oiLong,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'oiLongAggravated')]: en.signal.headline.oiLongAggravated,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'oiShort')]: en.signal.headline.oiShort,
    [notificationEventHeadlineKey(IDS.signalTriggered, 'oiShortAggravated')]: en.signal.headline.oiShortAggravated,
    [notificationEventVariantKey(IDS.signalTriggered, 'etfOutflow')]: en.signal.body.etfOutflow,
    [notificationEventVariantKey(IDS.signalTriggered, 'etfOutflowAggravated')]: en.signal.body.etfOutflowAggravated,
    [notificationEventVariantKey(IDS.signalTriggered, 'etfInflow')]: en.signal.body.etfInflow,
    [notificationEventVariantKey(IDS.signalTriggered, 'etfInflowAggravated')]: en.signal.body.etfInflowAggravated,
    [notificationEventVariantKey(IDS.signalTriggered, 'oiDrop')]: en.signal.body.oiDrop,
    [notificationEventVariantKey(IDS.signalTriggered, 'oiDropAggravated')]: en.signal.body.oiDropAggravated,
    [notificationEventVariantKey(IDS.signalTriggered, 'oiLong')]: en.signal.body.oiLong,
    [notificationEventVariantKey(IDS.signalTriggered, 'oiLongAggravated')]: en.signal.body.oiLongAggravated,
    [notificationEventVariantKey(IDS.signalTriggered, 'oiShort')]: en.signal.body.oiShort,
    [notificationEventVariantKey(IDS.signalTriggered, 'oiShortAggravated')]: en.signal.body.oiShortAggravated,
    [REASON(IDS.signalTriggered)]: en.signal.reason,
    // 市场状态两条通知的句子归能力包 i18n。
    ...marketStateNotificationCopy['en-US'],
    ...calendarNotificationCopy['en-US'],
    ...capitalFlowNotificationCopy['en-US'],


    [TITLE(IDS.macroEventLanded)]: en.macro.title,
    [notificationEventNamedKey(IDS.macroEventLanded, 'direction.above')]: en.macro.direction.above,
    [notificationEventNamedKey(IDS.macroEventLanded, 'direction.below')]: en.macro.direction.below,
    [notificationEventNamedKey(IDS.macroEventLanded, 'direction.matched')]: en.macro.direction.matched,
    // 指标名一张表：已注册按标识、自由文本按源站标题；表外就用原文（通知里拼的是字面量）。
    ...Object.fromEntries(
      Object.entries(indicatorNames).map(([id, name]) => [
        notificationEventNamedKey(IDS.macroEventLanded, `indicator.${id}`),
        name.en
      ])
    ),

    [notificationEventNamedKey(IDS.macroEventLanded, 'country.US')]: en.macro.country.US,
    [notificationEventVariantKey(IDS.macroEventLanded, 'values')]: en.macro.body.values,
    [notificationEventVariantKey(IDS.macroEventLanded, 'noPrevious')]: en.macro.body.noPrevious,
    [notificationEventVariantKey(IDS.macroEventLanded, 'noForecast')]: en.macro.body.noForecast,
    [notificationEventVariantKey(IDS.macroEventLanded, 'matched')]: en.macro.body.matched,
    [notificationEventNamedKey(IDS.macroEventLanded, 'periodicity.yoy')]: en.macro.periodicity.yoy,
    [notificationEventNamedKey(IDS.macroEventLanded, 'periodicity.mom')]: en.macro.periodicity.mom,
    [REASON(IDS.macroEventLanded)]: en.macro.reason,

    // The generated-post line only generates and never publishes, so the whole notice is marked as a test.
    [TITLE(IDS.postGenerationResult)]: postGenerationResultCopy['en-US'].title,
    [BODY(IDS.postGenerationResult)]: postGenerationResultCopy['en-US'].body,
    [REASON(IDS.postGenerationResult)]: postGenerationResultCopy['en-US'].reason,

    // High-score candidate accepted by the first review (PRD v75 §2.55/A136, §9.48.3).
    [TITLE(IDS.candidateHighScore)]: '🐍 Snake · High-score candidate',
    [notificationEventVariantKey(IDS.candidateHighScore, 'material')]: 'Material candidate, {score} pts.\n{headline}\nSource: {source}\nWhy: {why}',
    [notificationEventVariantKey(IDS.candidateHighScore, 'view')]: 'View candidate, {score} pts.\n{headline}\nSource: {source}\nWhy: {why}',
    [REASON(IDS.candidateHighScore)]: 'A candidate accepted by the first review and above the high-score line.',

    [TITLE(IDS.analysisConclusion)]: 'Analysis conclusion',
    [BODY(IDS.analysisConclusion)]: 'The conclusion from this analysis is ready.',
    // Same rule as above: say where the notice comes from, never what the reader subscribed to.
    [REASON(IDS.analysisConclusion)]: 'This notice comes from the analysis you were waiting for.',
    [TITLE(IDS.analysisFailed)]: 'Analysis did not run',
    [notificationEventVariantKey(IDS.analysisFailed, 'connection')]: 'The model service could not be reached, so no reading was produced. Check the model settings or your network, then try again.',
    [BODY(IDS.analysisFailed)]: 'This analysis did not finish; the timeline shows the failure and the retry.',
    [REASON(IDS.analysisFailed)]: 'An analysis failed while you were waiting for it.',
    // R40: a non-low-importance story reaches the desktop. Title and body are built at the source;
    // these are the fallback sentences used when a record is read without rendered copy.
    [TITLE(IDS.newsItemArrived)]: en.arrival.title,
    [BODY(IDS.newsItemArrived)]: en.arrival.body,
    [REASON(IDS.newsItemArrived)]: en.arrival.reason,
    // Hot-board new topics pushed to the phone as one batch (user decision 2026-12-24; product final r53 03 §17).
    [TITLE(IDS.squareHotTopicsNewTopics)]: '🐵 Monkey · {count} new hot topics',
    [BODY(IDS.squareHotTopicsNewTopics)]: '{items}',
    [REASON(IDS.squareHotTopicsNewTopics)]: 'New topics appeared on the hot board this round, so here they are.',
    // Daily Monkey intelligence digest (r57 P1; user approved r57 visible changes 2026-12-25).
    [TITLE(IDS.monkeyDailyDigest)]: "🐵 Monkey · Today's intelligence digest",
    [BODY(IDS.monkeyDailyDigest)]: '{sections}',
    [REASON(IDS.monkeyDailyDigest)]: "A short roundup of today's intelligence from Monkey.",
    // Blogger post view-growth alert (r55 §8.3.4, product final 2026-12-25): phone + center only, no actions/links.
    [TITLE(IDS.xBloggersHighGrowth)]: '🐵 Monkey · Blogger post view-growth alert',
    [BODY(IDS.xBloggersHighGrowth)]: "A blogger's post is gaining about {n} views per hour",
    [REASON(IDS.xBloggersHighGrowth)]: "A blogger post's view growth reached the alert threshold.",
    // Event-trade notifications for Dragon (contract §5 / §10.3, decided 2026-12-24 evening).
    // Only localized params are used; raw enum codes (action / confidence / outcome) are never printed.
    [TITLE(IDS.eventTradeScheduledConclusion)]: '🐉 Dragon · Trade call · {eventName}',
    [BODY(IDS.eventTradeScheduledConclusion)]: '{instrument} · {directionProbability}% directional probability. Paper call, not your account; includes the action, stop and expiry.',
    [REASON(IDS.eventTradeScheduledConclusion)]: 'You turned on scheduled-conclusion alerts for Dragon event trades.',
    [TITLE(IDS.eventTradeSuddenConclusion)]: '🐉 Dragon · Breaking trade call · {eventName}',
    [BODY(IDS.eventTradeSuddenConclusion)]: '{instrument} · {directionProbability}% directional probability. Paper call, not your account; includes the action, stop and expiry.',
    [REASON(IDS.eventTradeSuddenConclusion)]: 'You turned on breaking-conclusion alerts for Dragon event trades.',
    [TITLE(IDS.eventTradeStopTriggered)]: '🐉 Dragon · Stop triggered · {eventName}',
    [BODY(IDS.eventTradeStopTriggered)]: '{instrument} hit stop condition #{conditionIndex}; the call is closed at the stop.',
    [REASON(IDS.eventTradeStopTriggered)]: 'You turned on stop alerts for Dragon event trades.',
    [TITLE(IDS.eventTradeWaitTriggered)]: '🐉 Dragon · Wait condition met · {eventName}',
    [BODY(IDS.eventTradeWaitTriggered)]: 'The wait condition for {instrument} was met; the pre-written call was opened and its 60-minute window starts now.',
    [REASON(IDS.eventTradeWaitTriggered)]: 'You turned on wait-trigger alerts for Dragon event trades.',
    [TITLE(IDS.eventTradeExpiryReview)]: '🐉 Dragon · Expiry review · {eventName}',
    [BODY(IDS.eventTradeExpiryReview)]: 'The window for {instrument} has ended and the review is ready; it covers the outcome and lessons.',
    [REASON(IDS.eventTradeExpiryReview)]: 'You turned on expiry-review alerts for Dragon event trades.',
    // 酉鸡（跨资产策略师）：08:00 开盘定调；成品句由 rendered 覆盖，这三格是模板/回退。
    [TITLE(IDS.marketOpenVerdictReady)]: '🐔 Rooster · Opening Call',
    [BODY(IDS.marketOpenVerdictReady)]: "Today's opening call has been published.",
    [REASON(IDS.marketOpenVerdictReady)]: 'You turned on Rooster opening-call alerts.',
    // Rooster invalidation and intraday alerts (rendered copy overrides these fallbacks).
    [TITLE(IDS.marketOpenVerdictInvalidated)]: '🐔 Rooster · Call invalidated',
    [BODY(IDS.marketOpenVerdictInvalidated)]: 'A 24-hour call no longer counts.',
    [REASON(IDS.marketOpenVerdictInvalidated)]: 'You turned on Rooster invalidation alerts.',
    [TITLE(IDS.marketOpenIntradayAlert)]: '🐔 Rooster · Intraday alert',
    [BODY(IDS.marketOpenIntradayAlert)]: 'An intraday move needs a recheck.',
    [REASON(IDS.marketOpenIntradayAlert)]: 'You turned on Rooster intraday alerts.',
    // Line names used inside the analysis-quota sentence: they belong to this product's analysis lines,
    // so the platform copy table no longer carries them (v2.59).
    'notification.analysis-line.market-intelligence.event': 'market-move analysis',
    'notification.analysis-line.market-intelligence.calendar': 'calendar-event analysis',

    // R42: the capital readings changed. The source composes the finished sentence; this is the fallback.
  })
})

import type { NewsMagnitude } from '../news-sentiment/newsSentimentMagnitude'
import { NEWS_ENRICH_BODY_BUDGET } from './newsBodyBudget'
/**
 * 舆情的稳定契约：一条新闻的方向判断、它的引擎版本、以及可复核的证据。
 *
 * 这里是「新闻判断」，不是 impact / assessment：现有情绪聚合吃的是 impact，本条链路只吃
 * 文本事件，因此单独建一套记录，不修改既有 sentiment 语义（设计 154 §8）。
 */

export type NewsPolarity = 'bullish' | 'bearish' | 'neutral' | 'mixed'

export type NewsSentimentEngine = 'model' | 'rules'

/** 只认 BTC / ETH；无符号的新闻只进 crypto-market。 */
export type NewsSentimentSymbol = 'BTC' | 'ETH'

/**
 * 实体类别是跨媒体归并的判据本身，不是给界面看的修饰。
 *
 * 只共享「比特币／以太坊」的两条新闻可以是毫不相干的两件事：只要类别里留着 `asset`，
 * 任意两篇加密新闻都能凑够「共享两个实体」。所以连边条件必须要求其中至少一个不是资产。
 */
export type NewsSentimentEntityKind = 'person' | 'org' | 'bill' | 'asset' | 'event'

export type NewsSentimentEntity = {
  /** 归一化后的规范名：小写、去标点、折叠空白。 */
  name: string
  kind: NewsSentimentEntityKind
}

/**
 * 事件类别的**闭集**（架构师 2026-12-02 审计阻断 1）。
 *
 * 为什么不能再用自由短语：模型对「同一件事」两次调用必然给出两种措辞（`hearing` /
 * `congressional hearing`），跨媒体归并于是**永远失败而且不报错**——那正是当初不让模型直接写键的理由。
 * 闭集之后「同一个事件」才可判：两个字符串相等就是同一个类别，不相等就天然冲突。
 *
 * 11 个值只覆盖加密新闻里能稳定复现的类别；归类不了就是 `other`，**`other` 不参与连边**
 * （宁可漏并，不可误并）。加一个类别要同时改这里、提示词与 `newsSentimentStoryKey` 的用例。
 */
export const NEWS_SENTIMENT_EVENT_KINDS = [
  'exploit', 'halt', 'listing', 'delisting', 'etf-approval', 'enforcement',
  'macro-release', 'policy', 'market-move', 'etf-flow', 'capital-flow', 'corporate', 'other'
] as const

export type NewsSentimentEventKind = (typeof NEWS_SENTIMENT_EVENT_KINDS)[number]

/**
 * 新闻重量标尺（用户 2026-12-09 纠正）：重要性判的是「这条新闻本身有多重、相关人群多在意」，
 * **不是「对加密市场的影响范围」**。看主体地位、金额/规模绝对值、罕见程度、波及范围、讨论热度（参考），
 * 不许拿「是否影响 BTC/ETH」当依据。新闻线与热点线共用这一份，不许各写一份。
 * 阈值：≥3 值得深解读；≥4 且市场影响为「是」才考虑对外（发帖/推送）。
 */
export const NEWS_IMPORTANCE_SCALE = Object.freeze([
  { level: 1, definition: '极小/无关/纯背景科普（不该进情报）' },
  { level: 2, definition: '单个小项目/小币种，相关人群很窄' },
  { level: 3, definition: '一个板块或行业事件，相关人群关注，知道即可' },
  { level: 4, definition: '重大：主权/头部交易所/大型机构，金额或规模量级大，或波及整个行业' },
  { level: 5, definition: '极重：首次/多年未见/破纪录、跨行业、广泛讨论，可能改变格局' }
] as const)

/** 市场影响是独立一问（是/否）：直接影响 BTC/ETH 或主流资产价格、资金流、主流交易所/托管风险。 */
export const NEWS_MARKET_IMPACT_DEFINITION = '是否直接影响 BTC/ETH 或主流资产的价格、资金流、或主流交易所/托管风险'

/**
 * 事件类是**闭集分类键**（要能分组、筛选、统计），每个键一句定义；受众标签是**开放描述**，
 * 两者不是一回事——分类键必须穷举，描述不能穷举。
 */
export const NEWS_SENTIMENT_EVENT_KIND_DEFINITIONS: Readonly<Record<NewsSentimentEventKind, string>> = Object.freeze({
  exploit: '漏洞利用、被黑、攻击、资金被盗',
  halt: '停牌、暂停充值/提现/交易',
  listing: '上架/上线新交易对或产品',
  delisting: '下架/停止交易',
  'etf-approval': 'ETF 的监管批准或否决',
  enforcement: '诉讼、调查、处罚、禁令',
  'macro-release': '央行/财政部/统计机构发布数字或决定（利率决议、国债拍卖、CPI、GDP、非农）',
  policy: '政策表态/立法/监管规则，不是数据发布',
  'market-move': '价格本身的涨跌、突破、波动',
  'etf-flow': 'ETF 申购/赎回/净流入流出',
  'capital-flow': '稳定币增发/赎回、交易所净流、清算额等资金流',
  corporate: '公司融资、并购、人事、财报',
  other: '以上都不属于'
})

export function isNewsSentimentEventKind(value: unknown): value is NewsSentimentEventKind {
  return typeof value === 'string' && (NEWS_SENTIMENT_EVENT_KINDS as readonly string[]).includes(value)
}

/**
 * 闭集外的值一律归 `other`：不抛、不猜。
 *
 * 旧行没有这一列（`NULL`）也走这里——历史数据整批当成 `other`，只按实体连边，
 * 不会被一次迁移拆散。
 */
export function eventKindOf(value: unknown): NewsSentimentEventKind {
  return isNewsSentimentEventKind(value) ? value : 'other'
}

export type NewsDocumentState = 'available' | 'too-short' | 'failed'

export type NewsSentimentWindow = '1h' | '4h' | '24h' | '7d' | 'all'

/**
 * 舆情看这些文本源（2026-11-26 用户：把已注册的免费官方源标进舆情）。
 *
 * `federal-reserve-rss` 与 `cftc-rss` 是官方一手源，采集与分类器早就接好，只是以前被登记成
 * maintenance-only（不进任何读者可见用途）。旧的「CFTC 端点失效，P0 不启用」已过时，但**别照那句
 * 「2026-11-21 实测 index.xml 返回 200」去改地址**：那个地址返回的是新闻稿列表网页（text/html），
 * RSS 解析器一条都读不出来。真正可解析的官方 RSS 是 `/RSS/RSSGP/rssgp.xml`（`7bcffff15`）。
 *
 * 进这里只是**允许被评分**；具体一条进不进，还取决于分类器的 `sentimentEligible`
 * （Fed 只有 hawkish/dovish 文本为真，CFTC/SEC 只在 full-intelligence 时为真）。
 */
export const NEWS_SENTIMENT_SOURCE_IDS = [
  'sec-rss',
  'coindesk-rss',
  'binance-announcements',
  // 币安广场新闻流（Binance News）：2026-11-28 用户拍板接进舆情，逐条判定。
  'binance-square-news',
  'okx-latest-announcements',
  'federal-reserve-rss',
  'cftc-rss',
  // X 官方账号的 X 长文（Phase 1，r55）：与现有 7 源同路准入→评分→判读；x-accounts/x-bloggers 是 Phase 2，不在本表。
  'x-articles',
  // BlockBeats 律动中文快讯（r59）：与现有源同路准入→评分→判读；3h 准入闸仍按现有口径。
  'blockbeats-newsflash'
] as const

/**
 * 正文可抓的源：全部舆情源（本表与准入清单同值）。Binance 公告页有 WAF，正文改走公开 CMS detail API（§21.1 D7）；
 * Fed 与 CFTC 的新闻稿页是普通 HTML（2026-11-26 实测分别 1728 / 1076 字符可读正文），
 * X 长文走公开只读接口的 status 详情（结构化 JSON，不抓 x.com 页面）；抓不到正文时判定退回
 * 「标题 + 摘要」，界面照实说「仅依据标题与摘要判断」。
 */
export const NEWS_SENTIMENT_BODY_SOURCE_IDS = [
  'sec-rss',
  'coindesk-rss',
  'binance-announcements',
  // 广场正文走 detail 口（bodyTextOnly）；短讯常 150~200 字，够不到门槛就退回标题+摘要并标「正文有限」。
  'binance-square-news',
  'okx-latest-announcements',
  'federal-reserve-rss',
  'cftc-rss',
  'x-articles',
  // BlockBeats 快讯正文直接来自列表 payload（已清洗为纯文本），不另抓网页。
  'blockbeats-newsflash'
] as const

/** OKX 只对这三类公告打分（采集与时间线不变）。 */
export const OKX_SENTIMENT_ANN_TYPES = [
  'announcements-trading-updates',
  'announcements-api',
  'announcements-deposit-withdrawal-suspension-resumption'
] as const

export const NEWS_SENTIMENT_WINDOWS: readonly NewsSentimentWindow[] = ['1h', '4h', '24h', '7d']

/**
 * 只有这三个窗口能产出汇总分：既有情绪聚合（`aggregateSentimentSignals`）的 horizon 只有
 * `15m/1h/4h/24h`，7d 与 all 没有对应 horizon。7d 曾被原样当成 horizon 传进去，聚合按
 * `ageMs <= undefined` 把每条信号都滤掉——于是「7 天里有 66 条方向性标题」被写成
 * `directionalCount: 0` / `score: 0` / `label: neutral`。这不是「今天平静」，是把「算不了」
 * 说成了 0（170 §2「缺失必须具名、不补零」）。宁可没有 summary，也不给假读数。
 */
export const NEWS_SENTIMENT_AGGREGATE_WINDOWS = ['1h', '4h', '24h'] as const

export type NewsSentimentAggregateWindow = (typeof NEWS_SENTIMENT_AGGREGATE_WINDOWS)[number]

export function isNewsSentimentAggregateWindow(
  window: NewsSentimentWindow
): window is NewsSentimentAggregateWindow {
  return (NEWS_SENTIMENT_AGGREGATE_WINDOWS as readonly string[]).includes(window)
}

export const NEWS_SENTIMENT_WINDOW_MS: Readonly<Record<NewsSentimentWindow, number>> = {
  '1h': 60 * 60 * 1000,
  '4h': 4 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  all: 100 * 365 * 24 * 60 * 60 * 1000
}

/**
 * 提示词版本：改动提示词必须同时改它（只为来源留痕）。
 *
 * v3（2026-11-18）：强度改成**五档量尺**并写死进提示词（`NEWS_SENTIMENT_STRENGTH_SCALE`）。
 * v4（2026-12-03）：事件改成**闭集类别** `eventKind`（11 个值），归并键不再依赖实体里的自由短语。
 *
 * **升版本不会触发重评**：判断「这条要不要重判」的 `isCurrent` 只比较引擎与模型
 * （`newsSentimentScoringService.ts:471`），不看提示词版本；旧行保持原样，历史不回溯改写。
 * 所以「升到 v4 让旧行拿到 eventKind」这条路不存在——旧行仍是 NULL，归并时按 `other` 处理。
 */
export const NEWS_SENTIMENT_PROMPT_VERSION = 'news-polarity-v6'

/** 仅收录行（准入判定）的提示词版本：读侧据此给出显式 `judgmentState='admission-only'`。 */
export const NEWS_SENTIMENT_ADMISSION_PROMPT_VERSION = 'news-admission-v1'

/** 正文抽取器版本：选择器变更时递增，旧正文不会被当成新格式复用。 */

export const NEWS_SENTIMENT_LIMITS = Object.freeze({
  /** 正文落库上限（与正文抽取/富化预算同源：NEWS_ENRICH_BODY_BUDGET，唯一出处 schema/newsBodyBudget）。 */
  bodyChars: NEWS_ENRICH_BODY_BUDGET,
  /** 送模型的正文上限（比落库更短，控制成本）。 */
  promptBodyChars: 6_000,
  /** 证据引文上限。 */
  evidenceQuoteChars: 200,
  /** 单次查询返回上限。 */
  queryItems: 100,
  /** 详情正文回显上限（与正文落库上限同源：NEWS_ENRICH_BODY_BUDGET）。 */
  detailBodyChars: NEWS_ENRICH_BODY_BUDGET,
  /** 一条新闻最多带多少个实体：归并键只需要少数几个能区分事件的名字。 */
  entitiesPerItem: 12,
  /** `why` 上限（字符）。它本版不进推送，只入库供读者评估质量。 */
  whyChars: 40,
  /** 判定理由上限（字符）：四问第 3 问的答案超过就截断，不因此判无效。 */
  reasonTextChars: 120,
  /** 中文标题上限（字符）：评分同一次调用顺带产出的 `titleZh` 超长就截断。 */
  titleZhChars: 200,
  /** 实体名长度上限：超过它的多半是模型把整句塞进来了。 */
  entityNameChars: 60
})

export type NewsSentimentSettings = {
  /** 关闭后只用规则，界面必须标「规则判断」。 */
  modelScoringEnabled: boolean
  /** 空 = 未配置（本地不再用平台默认模型；打分交给申猴 agent）。 */
  providerId: string
  modelId: string
  updatedAt: string
}

export type NewsSentimentModelResolution = {
  source: 'explicit' | 'unavailable'
  providerId?: string
  modelId?: string
}

export type NewsSentimentSettingsView = {
  settings: NewsSentimentSettings
  resolution: NewsSentimentModelResolution
}

/**
 * 评分那一刻的界面语言快照（2026-12-08 用户口径）：语言只从通用设置的界面语言读一次，
 * 写进记录；显示按记录判，不按读者后来切的界面语言现算——否则历史理由/译文的语言会跟界面打架。
 */
export const NEWS_SENTIMENT_SCORED_LANGUAGES = ['zh-CN', 'en-US'] as const
export type NewsSentimentScoredLanguage = (typeof NEWS_SENTIMENT_SCORED_LANGUAGES)[number]

/**
 * 模型侧的失败码（闭集，用户 2026-11-11：状态字段必须是固定枚举，不许自由文本）。
 * 补充说明放别的字段，不塞进状态里。
 */
export const NEWS_SENTIMENT_MODEL_FAILURE_CODES = [
  'model-unavailable',
  'model-timeout',
  'model-invalid-output',
  'model-budget-exhausted',
  'model-degraded'
] as const
export type NewsSentimentModelFailureCode = (typeof NEWS_SENTIMENT_MODEL_FAILURE_CODES)[number]

/** 判定理由的结局：问到了 `done`；问不到记 `failed:<码>`——理由失败不影响极性与强度落库。 */
/** 深读闸的结论（用户 2026-12-10）：本地小模型先判「这条值不值得升级给更深一层的分析」。
 * `unanswered`＝没答出来（不判失败），与 `no` 分开——「没判」不等于「判了不值得」。 */
export type NewsSentimentDeepRead = 'yes' | 'no' | 'unanswered'

export type NewsSentimentReasonState = 'done' | `failed:${NewsSentimentModelFailureCode}`

/** 事实摘取的结局：失败时事实段缺席，下游回退读原文；不影响极性与强度落库。 */
export type NewsSentimentFactState = 'done' | `failed:${NewsSentimentModelFailureCode}`

/**
 * 中文标题的结局：`done` 有译文；`not-needed`＝英文界面整问跳过（不是失败、也不是「没有」）；
 * `failed:<码>` 问了但没拿到。
 */
export type NewsSentimentTitleTranslationState =
  | 'done'
  | 'not-needed'
  | `failed:${NewsSentimentModelFailureCode | 'title-too-long'}`

export type NewsSentimentJudgment = {
  polarity: NewsPolarity
  /**
   * 强度 1–5。**列已可空**（v17），且 2026-12-13 起**评分链不再写它**（量级口径由 GDELT
   * 三字段表达，strength 是第二套强度）。字段与列保留：老行照旧读回，新行写 NULL；
   * 类型放成可缺席，消费方按「缺席就不显示/不判」处理，不回落、不补值。
   */
  strength?: number
  /**
   * GDELT 三字段（2026-12-12 定，2026-12-13 接进评分链）：各存各的、互不推导。
   * 旧行/问不到＝缺席；不拿 strength 换算，也不写空对象。
   */
  impactGrade?: NewsMagnitude
  /**
   * 置信 0–100；**可缺席**：四问链路不问置信（用户 2026-12-08「问不到就 NULL，绝不填 50」），
   * 缺席＝这一项不可得，与 0 分（很不确定）是两件事。下游缺席就不显示，不补默认值。
   */
  confidence?: number
  symbols: NewsSentimentSymbol[]
  reasonCode: string
  evidenceQuote?: string
  /** 事实段的一句话状态（`done` / `failed:<码>`）：失败时下游回退读原文。 */
  factState?: NewsSentimentFactState
  /** 事实描述（用户 2026-12-09；≤120 字，只摘录不判断）；抽取失败就缺席，不写半截。 */
  factText?: string
  /** 与事实描述配套的原文引句（1–2 句）；没有事实段时一起缺席。 */
  factQuotes?: readonly string[]
  /**
   * 其中**没在正文里找到**的那几句（2026-12-09）：照样保留、由下游带注显示——
   * 内容判断不许卡 AI 输出，对不上是「标出来」，不是「丢掉」。
   */
  factQuotesUnverified?: readonly string[]
  /**
   * 事实句里**在正文中找不到原词**的人名/机构名/媒体名（2026-12-09 修「来源写错」）。
   *
   * 只记名字，不改句子：找不到可能是译名（「英国央行」对原文 Bank of England），也可能是编的
   * （真例：正文 Google Quantum AI ＋ KTH，事实句写「中国研究人员」）。事实段照发，附这条注。
   */
  factNamesUnverified?: readonly string[]
  /**
   * 受众标签（用户 2026-12-09）：**开放自由文本**，模型自己说「谁最关心这条」，
   * 不穷举、不做同义词归一、不建映射表。代码只去空白/引号、超 12 字截断；空则不落。
   * 因此它**不能用来做统计或筛选**（分不了组）；将来要按受众筛选，只能改成闭集，那是产品决定。
   */
  audienceTag?: string
  /**
   * 深读闸的结论（v11，用户 2026-12-10）。它是「要不要升级给更深一层分析」的结论，
   * 与重要性（新闻重量，输入）不是一回事。旧行 NULL＝没记录。
   */
  deepRead?: NewsSentimentDeepRead
  /** 深读的一句理由（≤30 字，可空）；空就不落，不写占位符。 */
  deepReadReason?: string
  /**
   * 强度依据（v15，用户 2026-12-11）：一句 ≤20 字说明「为什么是这个强度」。
   * **只对要推送的条目问**；拿不到就缺席，推送只写「强度 3/5」。
   */
  strengthReason?: string
  /**
   * 受众那一问的**原话**（v10，未按 12 字处理）。`audienceTag` 是给读者看的短版，
   * 而 R67 要求「取那句原文」：截断版不能替代原文，所以原话单独留一份。
   * 旧行 `NULL`＝没记录（那时只存过短版），读侧按「原文没留存」处理，不拿短版冒充。
   */
  audienceRaw?: string
  /** 判定理由一句话（用户 2026-12-08；≤120 字）；问不到就缺席，`reasonState` 记具名原因。 */
  reasonText?: string
  reasonState?: NewsSentimentReasonState
  /** 中文标题的结局；缺席＝旧行（只有 titleZh 有没有，没有结局记录）。 */
  titleTranslationState?: NewsSentimentTitleTranslationState
  /** 模型给的规范化实体集；规则兜底时没有，因此也拿不到归并键。 */
  entities?: NewsSentimentEntity[]
  /**
   * 事件类别（闭集，见 `NEWS_SENTIMENT_EVENT_KINDS`）：模型从 11 个里单选一个。
   *
   * 缺席（规则兜底、旧行）等于 `other`——不参与「共享事件」这条边。
   */
  eventKind?: NewsSentimentEventKind
  /** 一句为什么值得看（≤40 字符）。本版只入库，不进推送文案。 */
  why?: string
  /**
   * 中文标题（2026-12-07）：评分**同一次**调用顺带产出，不新增任何模型调用。
   *
   * 标题本来就是中文、模型没给、或旧行 → 缺席；缺席时调用方安静回落原文，不报「翻译失败」。
   * 它不参与情绪判定、触发与推送，只供界面显示。
   */
  titleZh?: string
  caveats: string[]
}

export type NewsSentimentRecord = NewsSentimentJudgment & {
  /**
   * GDELT 三字段（2026-12-12 定）：各存各的、互不推导；存 `scoring_json`。
   * 旧行缺席＝没记录，**不拿 strength 换算**。
   */
  impactGrade?: NewsMagnitude
  itemId: string
  sourceId: string
  publishedAt: string
  scoredAt: string
  /**
   * 标题与来源信任度（v5 起落库）。
   *
   * 按条解读要按**条目身份**建组、拼「什么时候收到哪条新闻」那行，而 `news_sentiment` 过去
   * 只有判定、没有标题——重启后没被重新采集的新闻就读不到身份（用户 2026-12-02 报的「引用建不出来」）。
   * 旧行 `NULL`＝没记录，读侧按「读不到」处理，**不编造**空标题。
   */
  title?: string
  sourceTrust?: string
  /** 当次评分的界面语言快照（v7）；旧行 NULL＝没记录，显示按当前界面语言回落。 */
  scoredLanguage?: NewsSentimentScoredLanguage
  engine: NewsSentimentEngine
  modelRef?: string
  promptVersion?: string
  ruleId?: string
  /** 跨媒体归并键；由 `storyKeyOf` 从实体集与 UTC 日桶确定性合成，没实体就没有。 */
  storyKey?: string
}

export type NewsDocumentRecord = {
  itemId: string
  sourceId: string
  url: string
  fetchedAt: string
  bodyText?: string
  bodyChars: number
  state: NewsDocumentState
  failureCode?: string
  /**
   * 这条正文是从哪条路找回来的（2026-12-10）：`article` 原文页、`search-result` 按标题搜到的其它报道、
   * `list-summary` 采集列表里的摘要（不是全文）。下游据此知道「这次判断基于什么信息量」。
   * 旧行 NULL＝没记录（那时只有原文一条路），读侧不把它当成 article。
   */
  bodySource?: 'article' | 'search-result' | 'list-summary'
  /** 已经补过几次正文（2026-12-10：入库一次、评分前一次，两次都失败就不再碰）。旧行 NULL＝没记录。 */
  bodyAttempts?: number
  /**
   * 正文是怎么拿到的（2026-12-10）：`structured` = 走源自家的结构化接口（如广场帖的内容口），
   * `generic` = 回落通用 HTML 抽取。旧行 NULL＝没记录（那时没分这两条路）。
   */
  extractPath?: 'structured' | 'generic'
}

/** 查询时的窗口与范围；scope=market 表示全市场。 */
export type NewsSentimentQuery = {
  asOf: string
  window: NewsSentimentWindow
  scope?: 'market' | NewsSentimentSymbol
  direction?: 'all' | NewsPolarity
  sourceId?: string
  limit?: number
  /**
   * 轻量单源补查（默认 false）：只回答「这个源在窗口内最新的一条是什么」。
   * 跳过 readiness/availableSources、autoAnalysis、空窗口未判定审计（countUnjudgedInWindow）、
   * summary、latestKnownItemAt 与 modelUnavailable；返回 NewsSentimentView 的最小子集
   * （state/asOf/generatedAt/window/items/caveats）。只供列表按来源保底补查（sourceId + limit 1）；
   * 首屏、完整列表与空态说明不能传。
   */
  lightweight?: boolean
}

/**
 * 四个源背后的状态，读时算好再交给界面。
 *
 * 卡片要分得清「四源没开」「开了没跑」「采集失败」这三种空——「窗口内没有消息」是第四种，
 * 「有数据但过期」是第五种。这五个状态如果让界面自己拼接，同一个判断就会在卡片、抽屉与
 * 后续消费者里各写一遍。这里只做汇总，逐源状态来自 `buildSourceCoverageAsOf` 的
 * `productionState`（那一处已经是「这个源现在怎么样」的唯一实现）。
 */
export type NewsSentimentSourceReadiness = Readonly<{
  total: number
  enabledCount: number
  failedCount: number
  neverRanCount: number
  failedSourceIds: string[]
  neverRanSourceIds: string[]
  /**
   * 当前开着的舆情源（含今天一条都没采到的）。抽屉的来源筛选项要能列出它们——只靠「窗口里有判定行」
   * 的话，一天只出几篇的源（Fed、CFTC）在安静的时段会从下拉里消失，读者没法选中它看空态。
   */
  enabledSourceIds?: string[]
  lastSuccessAt?: string
  /**
   * 已启用源里最慢的那个采集周期（毫秒），来自 `resolveRuntimeConfig` 的 `pollingIntervalSec`，
   * 不是写死的常数。卡片用它 ×3 判断「看到的这几条本身已经旧了」；没有任何可定周期的源时缺省。
   */
  maxCollectionIntervalMs?: number
}>

export const NEWS_SENTIMENT_CAVEATS = Object.freeze({
  bodyLimited: 'news-body-limited',
  modelUnavailable: 'news-model-unavailable',
  modelInvalidOutput: 'news-model-invalid-output',
  /** 本轮模型调用额度用完：其余条目按规则判断，下一次运行会再试。 */
  modelBudgetExhausted: 'news-model-budget-exhausted',
  /** 连续三条没有拿到模型判断后，本轮余下条目不再调用模型（154 §7.1 的熔断）。 */
  modelDegraded: 'news-model-degraded',
  emptyWindow: 'news-empty-window',
  queryFailed: 'news-query-failed'
})

export function isNewsPolarity(value: unknown): value is NewsPolarity {
  return value === 'bullish' || value === 'bearish' || value === 'neutral' || value === 'mixed'
}

export function isNewsSymbol(value: string): value is NewsSentimentSymbol {
  const upper = value.trim().toUpperCase()
  return upper === 'BTC' || upper === 'ETH'
}

/** 素材行形状随素材契约走；判读侧从 schema 取，免得每个文件各引一处。 */
export type { NewsMaterialRow } from '../contracts/newsMaterialFields'

import {
  calendarEventQuestions,
  capitalQuestions,
  sessionOpenQuestions,
  type SessionOpenQuestion,
  type SessionOpenQuestionId
} from './analysisSessionDialoguePrototype'
import { capitalQuietProfile } from './analysisSessionCapitalQuietProfile'
import { specsOf } from './analysisSessionQuestionSpecs'

/**
 * 多轮问答按档位**参数化**（用户 2026-12-06 23:0x）：酉鸡（盘口）、辰龙（发布解读）、
 * 子鼠（市场状态）……以后还有虎/羊/狗，**每档只加一份配置，不复制一套代码**。
 *
 * 一份配置回答五件事：
 * 1. 问题列表（每问带形状与是否骨架）；
 * 2. 每问只带哪些读数（metric 白名单；空数组＝这一问不带新数据）；
 * 3. 四段怎么落到 `sessionNarrative`（哪个问题进哪一段、显示用哪套标题）；
 * 4. 动作段与芯片分别对应哪一问；
 * 5. 时间轴那一行取哪一句（本版取第 1 问首句 + 芯片，与盘口一致）。
 */
export type SessionProfileId = 'session-open' | 'calendar-event' | 'market-state' | 'fear-greed' | 'positioning' | 'capital' | 'capital-quiet'

export type SessionQuestionSpec = Readonly<{
  id: SessionOpenQuestionId
  zh: string
  en: string
  /** 这一问的返回形状：散文 / 散文+两行动作 / 一行芯片。 */
  shape: 'prose' | 'prose-plus-two-lines' | 'chip-line'
  /** 骨架问：拿不到就整条失败；其余只缺自己那一段。 */
  fatal: boolean
  /** 这一问只带哪些读数（精确 metric 名）；空数组＝不带新数据。 */
  metrics: readonly string[]
  /** 只取最近 24 小时内的事件事实（盘口 Q3 用）。 */
  recentEvents?: boolean
  /**
   * 这一问**只许引用哪些标的**的读数（按事实的 `subject` 精确匹配）；缺席＝不过滤。
   *
   * 为什么要问级：同一族 metric 会同时有 BTC / ETH / 代币化纳指（`QQQUSDT`）三种 subject。
   * 「价格有没有印证」那一问只该看币价——2026-12-07 真机，那一问把 `QQQUSDT` 的 24 小时
   * -0.28% 混进了提示词（`[e26]`），读者看到的是「价格分析里混进了一个指数」。
   *
   * 缺席＝不过滤，是为了向后兼容：没写这条的档位行为一字不变（子鼠那几问本来就要五条腿）。
   */
  subjects?: readonly string[]
  /**
   * 这一问要的是哪一族读数：切出 0 条时用它写**具名缺口**（Chief 2026-12-06）。
   * 可选：不给就沿用旧行为（空切片什么都不说），所以新档必须逐问填上。
   */
  family?: SessionQuestionFamily
}>

/** 「缺的是哪一族读数」的读者话术（两种语言各一句）：缺口语从这里取，不在渲染处再写一份。 */
export type SessionQuestionFamily = Readonly<{ zh: string; en: string }>

export type SessionProfile = Readonly<{
  id: SessionProfileId
  questions: readonly SessionQuestionSpec[]
  /**
   * 四段人话的来源与标题：
   * - `previous` / `judgement` / `expectation` / `plan` 是 `sessionNarrative` 的四个键；
   * - 每段给「从哪几问答里取」（一段可以由两问合成，例如发布解读的「传导与定价」）；
   * - `labels` 决定详情用哪套标题（`session-open` 与 `calendar-event` 各一套文案键）。
   */
  narrative: Readonly<{
    labels: 'session-open' | 'calendar-event' | 'market-state' | 'fear-greed' | 'positioning' | 'capital'
    sections: readonly Readonly<{
      key: 'previous' | 'judgement' | 'expectation' | 'plan'
      from: readonly SessionOpenQuestionId[]
    }>[]
  }>
  /** 动作段（建议/避免）与芯片分别取哪一问。 */
  planQuestionId: SessionOpenQuestionId
  chipQuestionId: SessionOpenQuestionId
  /**
   * 时间轴那一行（也是推送正文第一行）取哪一问的**首句**。
   *
   * 不给就沿用旧口径（盘口取动作那句、发布解读取第一段）。资金面必须给：那一行讲的是
   * 「钱在往哪走」，不是动作——动作句上时间轴，读者扫过去看到的是一句建议。
   */
  summaryFrom?: SessionOpenQuestionId
  /**
   * 这一档要不要把**本次运行的账本触发读数**（阈值与触发值）注入问答。
   *
   * 子鼠与戌狗要：它们的「性质」一问只许读账本、不许从读数反推。
   */
  triggerBrief?: boolean
  /**
   * 账本触发读数注入**哪几问**（缺省＝辰龙那两问：关键变量、定价）。
   *
   * 寅虎要它进第一问：那一问的第一句就是「刚刚发生了什么 + 这意味着什么」，读数不在这里，
   * 模型只能自己编一个理由（2026-12-07 用户：「触发也要说明，刚刚发生了什么」）。
   */
  triggerBriefQuestionIds?: readonly SessionOpenQuestionId[]
  /**
   * 短版档：只写「一句结论 + 一个观察点 + 芯片」。
   *
   * 记录里落 `quiet: true`，渲染层据此只印两段；缺了它，读者会看到两个空的段标题。
   */
  quiet?: boolean
}>

/** 每问的 metric 白名单（盘口五问，原样搬过来）。 */
const SESSION_OPEN_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  previous: ['price-return-8h'],
  judgement: [
    'open-interest-change-24h-pct', 'open-interest-notional-usd', 'funding-rate-percent',
    'etf-net-flow-usd', 'etf-net-flow-5d-usd', 'etf-net-flow-20d-usd', 'fear-greed-index',
    'option-skew-risk-reversal-points', 'option-skew-change-5d-points'
  ],
  expectation: ['scheduled-at', 'scheduled-date', 'event-name', 'importance'],
  plan: [],
  chip: []
})

/** 辰龙那档每问的族名（旧切片函数也读这一份，避免两处各写一句）。 */
export const CALENDAR_QUESTION_FAMILIES: Readonly<Record<string, SessionQuestionFamily>> = Object.freeze({
  event: { zh: '这场发布的读数（事件名、时刻、实际/预期/前值）', en: 'the release readings (name, time, actual, consensus, previous)' },
  variables: { zh: '利率、美元与黄金的读数', en: 'the rate, dollar and gold readings' },
  transmission: { zh: '跨资产价格收益与相对强弱的读数', en: 'the cross-asset return and relative-strength readings' },
  pricing: { zh: '政策路径与 15 分钟反应的读数', en: 'the policy path and 15-minute reaction readings' }
})

/** 辰龙七问的 metric 白名单。 */
const CALENDAR_EVENT_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  event: ['event-name', 'scheduled-at', 'importance', 'actual', 'consensus', 'previous', 'revision'],
  variables: [
    'us-10y-yield', 'us-10y-yield-change-1d', 'us-10y-real-yield', 'us-10y-real-yield-change-1d',
    'us-2y-yield', 'us-2y-yield-change-1d', 'us-10y-breakeven-inflation', 'us-10y-2y-term-spread',
    'dollar-index-level', 'dollar-index-return-15m', 'dollar-index-return-1h', 'dollar-index-return-24h',
    'gold-price-usd-oz', 'cpi-12-month-percent'
  ],
  transmission: ['price-return-15m', 'price-return-2h', 'price-return-8h', 'price-return-24h', 'price-return-3d', 'relative-return-2h', 'funding-rate-percent'],
  pricing: ['policy-next-meeting-date', 'policy-implied-probability', 'policy-implied-probability-change-24h', 'policy-target-range', 'policy-last-decision-vote', 'price-return-15m'],
  scenarios: [],
  plan: [],
  chip: []
})

/**
 * 子鼠那套（**共振版**，市场状态线 2026-12-07 的规格）：主视角是「谁跟谁一起动」，
 * 不是「某条腿在动」——用户原话「子鼠应该站在市场共振的角度来分析问题，观察背离，给当前交易建议」。
 *
 * 三条口径写在这里，免得下一个人改回「某条腿」：
 * 1. **六问各自独立，只有叙述段合并**：`nature` + `sync` 合成「共振的结构与来路」一段（结构与
 *    来路要连着读才成立）；问本身仍各问各的、各切各的读数、各自判失败。
 * 2. **骨架是 `move` / `nature`**：拿不到就整条不发布；其余四问只缺自己那一段。
 * 3. **题面与正文只用读者说法**：不出现「这一拍 / 本拍 / 切片 / 快照 / 触发」，
 *    说「现在」「这一段」「这几条读数」。
 */
const MARKET_STATE_QUESTIONS: readonly SessionOpenQuestion[] = Object.freeze([
  {
    id: 'move',
    zh: '第一句二选一，两种都要能独立读懂（用户 2026-12-07 14:50）：**这次有读数可依时**，先说刚刚发生了什么——哪条腿、哪个窗口、涨跌多少、在什么时刻，再把现在的状态接在同一句里；**没有可依的读数时，直接写现状**——现在是什么状态、处在什么位置、意味着什么。**读者手动点的这一份**，第一句就写短的一句「这次是你手动点的，刚刚没有规则命中。」——读者看到一份分析，必须知道它为什么出现；除此之外一个字都不许写内部过程话（「有读数时」那一支更不许提），**也不许编一个理由**。第二句起再说现在哪些资产在一起动：BTC、ETH、纳指、美元、黄金，谁跟谁同向、谁在背离，各自朝哪个方向、动了多少。**不足三条腿有读数时，不许用「共振」这个词**，要明说「现在只有加密在交易，其余腿未开市或未更新」，且不许据此给方向——那是时段造成的，不是行情。只用这次给到的读数；某条腿没有读数就说它缺，不拿别的腿替它，也不许把「这一问没给到我」说成「市场上没有读数」。',
    en: 'Open with one of two sentences, and either must stand on its own (2026-12-07 14:50): **when this run has readings to go on**, say what just happened first — which leg, which window, how far it moved and at what time — then connect the current state in the same sentence; **when there are none, go straight to the state** — what it is, where it sits, and what it means. **When the reader started this run by hand**, open with the short sentence “you started this one by hand; no rule fired just now.” — a reader must know why this analysis exists; beyond that, no internal process remark (and none at all in the readings case), and **never invent a reason**. From the second sentence on, say which assets are moving together — for BTC, ETH, the Nasdaq 100, the dollar and gold: who is moving the same way, who is diverging, and how far each moved. **Use the word resonance only when at least three legs have readings**; otherwise say plainly that only crypto is trading and the other legs are closed or not updated, and do not draw a direction from it. Use only the readings given here; if a leg has no reading, say it is missing instead of standing in for it.'
  },
  {
    id: 'nature',
    zh: '这种一起动有多强、是什么结构？是全线同向（强共振）、还是只有 BTC 与 ETH 两条腿同向（币内共振）、还是各走各的（分化）。依据是这几条读数的对比：哪几条同号、哪几条反号、幅度差多少。**至少三条腿有读数才可以用「共振」这个词**；不足三条就明说「现在只有加密在交易，另外几条腿未开市或还没更新」，并且不许据此给方向——那是时段造成的，不是市场信号。',
    en: 'How strong is this co-movement, and what shape does it have — all legs the same way, only BTC and ETH together, or each on its own? Base it on which readings share a sign, which do not, and how far apart the sizes are.'
  },
  {
    id: 'sync',
    zh: '这种同向是怎么来的？走避险那条（美元走强、黄金也走强、风险资产走弱），还是走折现率那条（美元走强、黄金走弱），还是普涨（美元走弱）。有事件在推就点名是哪一场；没有就写缺口，不要猜。',
    en: 'Where does this co-movement come from: the safe-haven route (dollar and gold both up, risk assets down), the discount-rate route (dollar up, gold down), or a broad rally (dollar down)? Name the event if one is driving it; if none is known, say it is missing.'
  },
  {
    id: 'watch',
    zh: '这种共振接下来靠什么判断是延续还是瓦解？给两三条可判定的观察点，每条写清「看到什么算它变了」（例如美元 1 小时收益由正转负、BTC 对 ETH 的相对收益回到零附近）。只用上面引用过的读数；不预测价位、不编百分比。',
    en: 'What would tell you this co-movement continues or breaks down? Give two or three checkable points, each saying what would count as a change; use only the readings already cited, no price targets or invented percentages.'
  },
  {
    // chip 排在 plan **之前**：动作那一问要按置信度约束自己（低置信度只许观望/先不动），
    // 排在后面就看不到那一行了（真机 mi-ar-ff3c9043：置信度低却点名「主攻只看 ETH」）。
    id: 'chip',
    zh: '只回答一行：方向：偏多/偏空/震荡｜置信度：高/中/低。判不出方向写「暂不判断」，不要写成「震荡」。置信度拿不准就写「低」，并用一句话说明为什么低。',
    en: 'One line only: direction and confidence. If the direction cannot be judged, write 暂不判断, not 震荡; if the confidence is unsure, write low and say why in one sentence.'
  },
  {
    id: 'plan',
    zh: '该怎么做？先一句话说清现在这个共振局面，然后另起两行固定写「建议：…」「避免：…」。这两行只写动作（等确认再进、分批、减半、不追第一根放量、先不动、观望），不写数字、百分比、价位或仓位。依据不足就两侧都写「依据不足，先不动」。**上一问的置信度是「低」时，只许写观望、先不动、等确认这一类，不许点名主攻品种、也不许说分批跟进**。',
    en: 'What should the reader do? One sentence on the setup, then two lines: 建议 and 避免 — actions only (wait for confirmation, scale in, halve, do not chase the first volume spike, stay put, stand aside), no numbers, percentages, price levels or position sizes.'
  },
])

/**
 * 每问的 metric 白名单（共振版）。逐条核过：这些名字在 `analysisModelVocabulary` 里都有可读名，
 * 写错一个就会切出 0 条、变成一句缺口——所以白名单不是随手写的。
 *
 * 越界的读数一律不进来：持仓（`funding-rate-percent`、`open-interest-change-24h-pct`）属永续持仓线，
 * 日历（`scheduled-at` 等）属日历线；带了它们，模型就会拿别人的数写自己的观察点。
 */
const MARKET_STATE_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // 谁在一起动：15 分钟与 2 小时两条窗口（共振看的是同一段时间），加美元两条与黄金水平。
  move: ['price-return-15m', 'price-return-2h', 'dollar-index-return-15m', 'dollar-index-return-1h', 'gold-price-usd-oz'],
  // 结构：2 小时与 8 小时更稳（15 分钟容易只是噪声），加相对强弱与美元两条。
  nature: ['price-return-2h', 'price-return-8h', 'dollar-index-return-1h', 'dollar-index-return-4h', 'relative-return-2h'],
  // 来路：24 小时 + 美元水平与 24 小时 + 黄金价格 + 相对强弱（避险与折现率靠黄金那条腿分）。
  sync: ['price-return-24h', 'dollar-index-level', 'dollar-index-return-24h', 'gold-price-usd-oz', 'relative-return-2h'],
  // 观察点：只带「延续 / 瓦解」要看的窗口。
  watch: ['price-return-24h', 'price-return-3d', 'dollar-index-return-24h', 'relative-return-2h', 'gold-price-usd-oz'],
  plan: [],
  chip: []
})

/** 子鼠每问要的是哪一族读数：切出 0 条时写成具名缺口，不画空段落。 */
const MARKET_STATE_FAMILIES: Readonly<Record<string, SessionQuestionFamily>> = Object.freeze({
  move: { zh: '各条腿这一段的方向与幅度读数（15 分钟 / 2 小时）', en: 'the direction and size readings for every leg (15m / 2h)' },
  nature: { zh: '判断共振结构要的读数（2 小时 / 8 小时收益、相对强弱、美元）', en: 'the readings that decide the shape (2h / 8h returns, relative strength, dollar)' },
  sync: { zh: '判断来路要的读数（24 小时收益、美元水平、黄金价格）', en: 'the readings that decide the source (24h returns, dollar level, gold price)' },
  watch: { zh: '判断延续或瓦解要看的窗口读数', en: 'the window readings that decide continuation' }
})


/** 盘口（酉鸡）：五问，前两问是骨架。 */
export const sessionOpenProfile: SessionProfile = Object.freeze({
  id: 'session-open',
  questions: specsOf(sessionOpenQuestions, SESSION_OPEN_METRICS, ['previous', 'judgement'], ['expectation']),
  narrative: {
    labels: 'session-open' as const,
    sections: [
      { key: 'previous' as const, from: ['previous'] as const },
      { key: 'expectation' as const, from: ['expectation'] as const },
      { key: 'judgement' as const, from: ['judgement'] as const },
      { key: 'plan' as const, from: ['plan'] as const }
    ] as const
  },
  planQuestionId: 'plan',
  chipQuestionId: 'chip'
})

/** 发布解读（辰龙）：七问，前两问是骨架；传导与定价合成一段。 */
export const calendarEventProfile: SessionProfile = Object.freeze({
  id: 'calendar-event',
  questions: specsOf(calendarEventQuestions, CALENDAR_EVENT_METRICS, ['event', 'variables'], [], CALENDAR_QUESTION_FAMILIES),
  narrative: {
    labels: 'calendar-event' as const,
    sections: [
      { key: 'previous' as const, from: ['event'] as const },
      { key: 'judgement' as const, from: ['variables'] as const },
      { key: 'expectation' as const, from: ['transmission', 'pricing'] as const },
      { key: 'plan' as const, from: ['scenarios'] as const }
    ] as const
  },
  planQuestionId: 'plan',
  chipQuestionId: 'chip'
})

/** 市场状态（子鼠）：六问，前两问是骨架。 */
export const marketStateProfile: SessionProfile = Object.freeze({
  id: 'market-state',
  questions: specsOf(MARKET_STATE_QUESTIONS, MARKET_STATE_METRICS, ['move', 'nature'], [], MARKET_STATE_FAMILIES),
  narrative: {
    labels: 'market-state' as const,
    sections: [
      { key: 'previous' as const, from: ['move'] as const },
      // 结构与来路合成一段：六问本身不合并，只有叙述段合并（结构与来路连起来读才成立）。
      { key: 'judgement' as const, from: ['nature', 'sync'] as const },
      { key: 'expectation' as const, from: ['watch'] as const },
      { key: 'plan' as const, from: ['plan'] as const }
    ] as const
  },
  planQuestionId: 'plan',
  chipQuestionId: 'chip',
  // 触发读数只进第一问（`move`）：「刚刚发生了什么」那一段只能读账本，不许从读数倒推。
  // 读数键已登记进 `analysisTriggerBrief`（急动 returnPercent/thresholdPercent、区间突破
  // observedPercent/thresholdPercent）；账本没写阈值时那一段只写读数并注明「这次没有阈值读数」。
  triggerBrief: true,
  triggerBriefQuestionIds: ['move'] as const
})

/**
 * 资金面那档的三族读数（缺口语用）：**不填族名就等于空手问模型**，所以三问各给一句。
 *
 * `watch` / `plan` / `chip` 本来就不带读数，这里**故意不给族名**——给了族名而白名单是空的，
 * 运行时会把它判成「这一问一条都没读到」，于是每一轮都写缺口、永不调模型。
 */
const CAPITAL_QUESTION_FAMILIES: Readonly<Record<string, SessionQuestionFamily>> = Object.freeze({
  flow: { zh: '稳定币与 ETF 净流的读数', en: 'the stablecoin and ETF flow readings' },
  persistence: { zh: '7 日 / 30 日与 5 日 / 20 日这些更长窗口的读数', en: 'the longer-window readings (7d, 30d, 5d, 20d)' },
  divergence: { zh: '价格与背离判定的读数', en: 'the price and divergence readings' }
})

/**
 * 未羊五问的 metric 白名单（2026-12-06 规格，只写快照里真有的名字）。
 *
 * 两处刻意的取舍：
 * - **稳定币没有百分比事实**（`projectCapital` 只投美元），所以白名单里没有任何 percent，
 *   第一问的问题文本也不许模型自己换算；
 * - **ETF 的 5/20 日累计只在窗口完整时才成为事实**，缺了就是缺口，不是 0。
 */
const CAPITAL_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  flow: ['current-usd', 'change-1d-usd', 'etf-net-flow-usd'],
  persistence: ['change-7d-usd', 'change-30d-usd', 'etf-net-flow-5d-usd', 'etf-net-flow-20d-usd'],
  divergence: ['price-return-24h', 'price-return-3d', 'relative-return-2h', 'divergence-flows-price', 'divergence-liquidity-leverage'],
  watch: [],
  plan: [],
  chip: []
})

/**
 * 资金面（未羊）：五问 + 芯片，钱在进还是出与「持续还是一次性」是骨架。
 *
 * 时间轴那一行取第一问的首句（`summaryFrom`）：资金面要说的第一件事是钱往哪走，
 * 不是「该怎么做」——动作句上时间轴，读者扫过去看到的是一句建议。
 */
export const capitalProfile: SessionProfile = Object.freeze({
  id: 'capital',
  questions: specsOf(capitalQuestions, CAPITAL_METRICS, ['flow', 'persistence'], [], CAPITAL_QUESTION_FAMILIES),
  narrative: {
    labels: 'capital' as const,
    sections: [
      { key: 'previous' as const, from: ['flow'] as const },
      { key: 'judgement' as const, from: ['persistence'] as const },
      { key: 'expectation' as const, from: ['divergence', 'watch'] as const },
      { key: 'plan' as const, from: ['plan'] as const }
    ] as const
  },
  planQuestionId: 'plan',
  chipQuestionId: 'chip',
  summaryFrom: 'flow'
})

/**
 * 寅虎（恐惧贪婪，**四层看情绪**，用户 2026-12-07 定）：六问，只有第 1 问是骨架。
 *
 * 四层按顺序进问题：①水平与变化（在哪一档只是起点）②时间结构（档内连续几天、是不是一年极值）
 * ③多路证据一致不一致（指数、防跌保费、资金费率、ETF 净流、稳定币、舆情）④价格是否印证
 * （同向只算确认，反向才有信息量）。
 *
 * 三条口径写在这里，免得下一个人改回去：
 * 1. **复合指数不许复述成单一判断**：「6 分所以怕」「极度恐惧给震荡」都算错；判不出写「暂不判断」。
 * 2. **两腿不许相加**：指数回答「市场怕不怕」，偏斜回答「保费贵不贵」；也不许用「互相印证」当结论，
 *    要点名哪几路同向、哪几路分歧。
 * 3. **骨架只有第 1 问**：偏斜缺、多路缺都照常出结论，只缺自己那一段；时间结构那几个新事实
 *    还没进快照时走具名缺口，不判死。
 * 4. **两态摘要**（用户 2026-12-07 二次纠正）：有触发读数先说「刚刚发生了什么」，没有就直接写现状；
 *    「手动发起 / 没有触发读数」这类内部过程话一个字都不进正文（判定行已经写了谁触发）。
 *    三要素恒定：当前情绪（第 1 问）→ 原因与结论（第 2 问六路 + 第 3 问价格）→ 未来预期（第 4 问）。
 * 5. **动作固定收尾**：第 5 问是全文最后一段的操作建议（建议／避免各一行，不写数字与价位）；
 *    芯片在它之前问，所以「置信度低只许观望／先不动／等确认、不许点名主攻」这一条执行得了。
 */
const FEAR_GREED_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // ①水平与变化 + ②时间结构：档位、上一档、变化点数、档内连续天数、一年分位与基数。
  previous: [
    'fear-greed-index', 'fear-greed-band', 'fear-greed-previous-band', 'fear-greed-change-points',
    'fear-greed-band-streak-days', 'fear-greed-percentile', 'fear-greed-percentile-basis-days'
  ],
  // ③多路证据：偏斜（防跌保费）三项、资金费率、ETF 净流（当日＋5 日）、稳定币（水平＋1 日变化）、舆情。
  // 指数与档位在第一问，不在这里重复；ETF 20 日累计不进——它讲的是趋势，不是这一路的「现在」。
  judgement: [
    'option-skew-risk-reversal-points', 'option-skew-change-5d-points', 'option-skew-coverage-days',
    'funding-rate-percent', 'etf-net-flow-usd', 'etf-net-flow-5d-usd',
    'current-usd', 'change-1d-usd', 'news-sentiment'
  ],
  // ④价格印证：只两条窗口，不带第三条腿。
  divergence: ['price-return-24h', 'price-return-3d'],
  expectation: [],
  plan: [],
  chip: []
})

/** 虎每问要的是哪一族读数：切出 0 条时写成具名缺口，不在渲染处另写一句。 */
const FEAR_GREED_FAMILIES: Readonly<Record<string, SessionQuestionFamily>> = Object.freeze({
  previous: { zh: '情绪水平与时间结构的读数（档位、上一档、变化点数、档内连续天数、一年分位与基数）', en: 'the sentiment level and time-structure readings (band, previous band, points changed, days in band, percentile and its basis)' },
  judgement: { zh: '六路证据的读数（指数、期权偏斜、资金费率、ETF 净流、稳定币、舆情）', en: 'the six evidence legs (index, option skew, funding rate, ETF flows, stablecoins, news sentiment)' },
  divergence: { zh: '价格窗口的读数（24 小时与 3 天收益）', en: 'the price-window readings (24-hour and 3-day returns)' }
})

const FEAR_GREED_QUESTIONS: readonly SessionOpenQuestion[] = Object.freeze([
  {
    id: 'previous',
    zh: '第一句二选一，两种都要能独立读懂：**有触发读数时**，先说刚刚发生了什么变化——从哪一档掉到哪一档、跨了几档、变化了多少点，再把现在的状态接在同一句里；**没有触发读数时，直接写现状**——当前情绪是什么状态、处在什么位置、意味着什么。不管有没有触发读数，**一个字都不许写内部过程话**：「这次是你手动发起的」「没有触发读数」「无触发」都不许进正文（判定行已经写了是谁触发的）。这一句就是这一行的摘要，**不许用只念数字的句子开头**，「6 分、比上次低 2 分、没换档」这样单独成句就是不合格。第二句起再给读数：现在情绪在哪一档、往哪走（档位直接引用，不要按分数自己划）、比上一份变了多少点、有没有换档、在这档连续待了几天（直接引用档内连续天数）、这一年算不算极值——提到分位就必须同时报基数天数，不足 300 天不提分位。缺哪个数就说缺哪个，不要拿别的数顶。',
    en: 'Open with one of two sentences, and either must stand on its own: **when there is a trigger reading**, say what just changed — which band it fell from and to, how many bands it crossed and by how many points — then connect the current state in the same sentence; **when there is no trigger reading, go straight to the state** — what sentiment is, where it sits, and what it means. With or without a trigger reading, **never put an internal process remark in the body**: “you started this one by hand”, “no trigger reading”, “no trigger” are all out (the judgement row already says who started it). That sentence is this row\'s summary, so **do not open with a sentence that only reads out numbers**; “6 points, 2 lower than last time, same band” on its own does not pass. From the second sentence on, give the readings: which band sentiment is in and where it is heading (quote the band, do not re-derive it from the score), the points changed since the previous reading and whether the band changed, how many days it has stayed in this band, and whether this is a one-year extreme — quoting a percentile requires naming its basis in days; below 300 days, do not mention a percentile. If a reading is missing, say which one; do not substitute another.'
  },
  {
    id: 'judgement',
    zh: '六路证据一致吗？指数、防跌保费（期权偏斜，含它在往哪边动）、资金费率、ETF 净流、稳定币、舆情，逐路给方向（走强／走弱／没变／没拿到），再点名哪几路同向、哪几路分歧。指数与偏斜是两件事，不许相加；也不许用「互相印证」当结论代替点名。',
    en: 'Do the six legs agree? Index, protection premium (option skew, including which way it is moving), funding rate, ETF flows, stablecoins and news sentiment: give each a direction (stronger, weaker, unchanged, not available), then name which legs agree and which diverge. The index and the skew are two things; never add them, and never answer with “they confirm each other” instead of naming the legs.'
  },
  {
    id: 'divergence',
    zh: '价格有没有印证？用 24 小时与 3 天的价格收益，说清是哪一种：怕但没人卖、跌了才怕、贪但钱在撤，还是同向。同向只算确认，反向才是信息；不要顺手解释为什么会背离。',
    en: 'Does price confirm it? Using the 24-hour and 3-day returns, say which one it is: fear with no selling, fear that only followed a fall, greed while money leaves, or the same direction. Agreement only confirms; divergence is the information — do not go on to explain why it diverged.'
  },
  {
    id: 'expectation',
    zh: '现在处在什么阶段？第一句必须直接给判断本身——出清、中继、拥挤、钝化，四选一，再用一句说清凭上面哪几路判的；**不许只列条件不给判断**，列了一串「看到什么才算转折」却说不出现在是什么阶段，就是不合格。第二句起再说转折条件：看到哪条读数怎么变才算转折，条件要指向具体读数（哪一条、往哪个方向、越过什么算变），不预测点位、不写「历史上通常」。',
    en: 'Which stage is this? The first sentence must give the call itself — capitulation, continuation, crowding, or blunting, pick one — with one clause on which legs decided it; **never list conditions without the call**; a run of “what would count as a turn” with no stage named does not pass. From the second sentence on, give the turn conditions: name the reading, its direction and the boundary, with no price targets and no “historically it usually”.'
  },
  {
    id: 'chip',
    zh: '只回答一行：方向：偏多/偏空/震荡｜置信度：高/中/低。方向指这份情绪对风险偏好的含义，不是指数本身的涨跌。指数在极度恐惧或极度贪婪档时不许给「震荡」；给不出方向就写「暂不判断」并说缺哪一路；证据打架写「信号冲突」并说哪两路。偏斜缺、或多路证据缺两路以上，置信度不许给「高」。不要写别的。',
    en: 'One line only: direction (偏多 / 偏空 / 震荡) and confidence (高 / 中 / 低). The direction is what this sentiment means for risk appetite, not where the index is going. In the extreme-fear or extreme-greed band, do not answer 震荡; if no direction can be judged, write 暂不判断 and name the missing leg; if the evidence conflicts, write 信号冲突 and name the two legs. With the skew missing, or two or more legs missing, the confidence may not be 高. Nothing else.'
  },
  {
    id: 'plan',
    zh: '该怎么做？这一段是全文最后一段的**操作建议**：先用一句话说这份情绪对持仓的含义（不是指数会怎么走），然后另起两行固定写「建议：…」「避免：…」；这两行只写动作（不追、减半、分批、等确认再进、先不动），不写数字、百分比、价位或仓位。**芯片置信度是「低」时，这里只许写观望／先不动／等确认，不许点名主攻品种，也不许说分批跟进**——置信度低还给主攻，是把不确定当确定卖。依据不足就两侧都写「依据不足，先不动」。',
    en: 'What should the reader do? This is the **last section of the body — the action call**: one sentence on what this sentiment means for a position (not where the index is going), then two fixed lines: 建议 and 避免 — actions only (do not chase, halve, scale in, wait for confirmation, stand aside), no numbers, percentages, price levels or position sizes. **When the chip\'s confidence is 低, this section may only say stand aside / do not act yet / wait for confirmation; it must not name a primary instrument and must not suggest scaling in** — a low-confidence call that names a primary target sells uncertainty as certainty. With too little to go on, write “too little to act on” on both lines.'
  }
])
export const fearGreedProfile: SessionProfile = Object.freeze({
  id: 'fear-greed',
  questions: specsOf(FEAR_GREED_QUESTIONS, FEAR_GREED_METRICS, ['previous'], [], FEAR_GREED_FAMILIES,
    // 「价格有没有印证」只许看币价：同一族 metric 里还有代币化纳指 `QQQUSDT`——2026-12-07 真机
    // 它混进了那一问的提示词（`[e26]`），读者看到「价格印证」里冒出指数。
    { divergence: ['BTC', 'ETH'] }),
  narrative: {
    labels: 'fear-greed' as const,
    sections: [
      { key: 'previous' as const, from: ['previous'] as const },
      // 多路证据与价格印证合成一段：分开读会把「哪几路同向」与「价格跟没跟」割成两段。
      { key: 'judgement' as const, from: ['judgement', 'divergence'] as const },
      { key: 'expectation' as const, from: ['expectation'] as const },
      { key: 'plan' as const, from: ['plan'] as const }
    ] as const
  },
  planQuestionId: 'plan',
  chipQuestionId: 'chip',
  summaryFrom: 'previous',
  // 触发读数进第一问：那一问的第一句要写「刚刚发生了什么」，账本里才有跳幅与是否跨档。
  triggerBrief: true,
  triggerBriefQuestionIds: ['previous'] as const
})

/**
 * 戌狗（永续持仓与资金费率，用户 2026-12-07 定稿的四段）：持仓×价格 / 费率与拥挤 /
 * 环境与接下来盯什么 / 操作建议。六问里前两问骨架。
 *
 * **问法点名要引用什么，这里就放什么**（守卫 `analysisSessionProfilesPositioning.test.ts` 逐问钉）：
 * 白名单少一条，模型照问题作答就会被核出处判成 `number-not-traced`——2026-12-07 真机
 * `mi-ar-0ada0efa` 第二问就是这么整条失败的。只补问法点名的读数，不放宽成「全部可引用」。
 */
const POSITIONING_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // 持仓 × 价格：两个数缺一个就判不出「谁在推」（价涨+持仓增＝新多，价跌+持仓增＝新空）。
  previous: ['open-interest-notional-usd', 'open-interest-change-24h-pct', 'price-return-24h'],
  // 只讲费率：与持仓同向/背离归第一段，这里不引持仓；但费率×价格那一支在这里，用同一个 24 小时窗口。
  judgement: ['funding-rate-percent', 'positioning-state', 'price-return-24h'],
  // 环境三块：资金面（稳定币 + ETF 净流）、宏观（最近一场已登记发布的时刻）、情绪（档位）。
  transmission: ['change-1d-usd', 'etf-net-flow-usd', 'event-name', 'scheduled-at', 'fear-greed-band'],
  expectation: [],
  plan: [],
  chip: []
})
const POSITIONING_QUESTIONS: readonly SessionOpenQuestion[] = Object.freeze([
  { id: 'previous', zh: '近 24 小时，持仓是加还是在减、价格是涨还是跌？BTC、ETH 各说一句：持仓名义额与 24 小时变化，配上 24 小时价格收益；然后按四象限说清这波是谁在推——价涨且持仓增＝新多进场；价涨且持仓减＝空头回补，涨得虚；价跌且持仓增＝新空进场；价跌且持仓减＝多头被清。两个资产不在同一象限就分开说。持仓或价格任一没读到，就说这一段判不了，不许拿另一条腿顶。', en: 'Over the last 24 hours, is open interest building or fading and which way did price go? One line each for BTC and ETH: notional open interest with its 24-hour change, next to the 24-hour return. Then name the quadrant: price up with open interest up is new longs; price up with open interest down is short covering that may not hold; price down with open interest up is new shorts; price down with open interest down is longs being flushed. Say it per asset when the two differ. With either reading missing, say this section cannot be judged instead of standing in.' },
  { id: 'judgement', zh: '费率现在什么状态？分别给 BTC、ETH 的资金费率与符号，说清谁付钱给谁；再说这一段费率是在往上抬还是往下落、相对它自己最近的几个结算点是紧还是松——只用「偏紧／偏松／接近拥挤」这类定性说法，不写基准数值，也不引用外部常见水平；并用同一个 24 小时窗口的价格收益说一句：费率与价格是同向还是背离。两个资产的费率方向不一致就分开说。', en: 'What state is funding in? Give both rates and their signs, and who pays whom. Then say whether funding is rising or falling and whether it is tight or loose against its own recent settlements — qualitatively only (tight, loose, near crowded), with no benchmark numbers and no outside typical level; and using the same 24-hour price return, say whether funding and price agree or diverge. Split the two assets when they point different ways.' },
  { id: 'transmission', zh: '这一拍的环境是配合还是不配合？三句各说一件事，只用这一问给到的读数：①资金面——稳定币最近一个完整 UTC 日的净流方向，以及 BTC、ETH 现货 ETF 最近一个交易日的净流方向；②宏观——这一问给到的日历读数里，时刻最近的一场发布是什么、几点（只点名，不判断好坏）；③情绪——恐惧贪婪是不是处在极值档，不是就直说不是。只说方向，不报金额。哪一块这次没读到就写「资金面这次没拿到」这样的具名缺口，不许拿别块顶；配合度由你判，但不要替资金面、宏观、情绪各自下判断。', en: 'Does the backdrop help or not? Three sentences, one each, using only the readings attached here: (1) capital — the direction of the stablecoin net flow over the last complete UTC day and of the BTC and ETH spot ETF net flow on their latest trading day; (2) macro — the nearest scheduled release among the calendar readings here, naming it and its time (what and when only, no judgement); (3) sentiment — whether the fear-and-greed band is at an extreme, and say plainly when it is not. Directions only, no amounts. Name the block that was not read instead of standing in with another; the overall fit is your call, but do not rule separately on capital, macro or sentiment.' },
  { id: 'expectation', zh: '接下来盯什么？只写下一拍与下一次结算要看的二三条读数与条件（持仓是否继续缩、费率是否回正或继续走负），以及什么情况说明这次判断失效；不预测点位、不写具体时刻。', en: 'What to watch next? Two or three readings and conditions for the next tick and the next settlement, plus what would invalidate the call; no price targets and no timestamps.' },
  { id: 'plan', zh: '该怎么做？先用一句话说局面，然后另起两行「建议：…」「避免：…」；只写动作，不写数字、百分比或价位。', en: 'What should the reader do? One sentence on the setup, then two lines: 建议 and 避免 — actions only, no numbers or price levels.' },
  { id: 'chip', zh: '只回答一行：方向：偏多/偏空/震荡｜置信度：高/中/低。不要写别的。', en: 'One line only: direction and confidence. Nothing else.' }
])
export const positioningProfile: SessionProfile = Object.freeze({
  id: 'positioning',
  // `subjects`：持仓与价格这两条腿只许引用 BTC / ETH——同一族 metric 还有代币化纳指（QQQUSDT）。
  questions: specsOf(POSITIONING_QUESTIONS, POSITIONING_METRICS, ['previous', 'judgement'], [], {}, { previous: ['BTC', 'ETH'] }),
  narrative: {
    labels: 'positioning' as const,
    sections: [
      { key: 'previous' as const, from: ['previous'] as const },
      // 费率段只含费率；环境与「盯什么」合成一段。
      { key: 'judgement' as const, from: ['judgement'] as const },
      { key: 'expectation' as const, from: ['transmission', 'expectation'] as const },
      { key: 'plan' as const, from: ['plan'] as const }
    ] as const
  },
  planQuestionId: 'plan',
  chipQuestionId: 'chip',
  summaryFrom: 'previous'
})

export const SESSION_PROFILES: Readonly<Record<SessionProfileId, SessionProfile>> = Object.freeze({
  'session-open': sessionOpenProfile,
  'calendar-event': calendarEventProfile,
  'market-state': marketStateProfile,
  capital: capitalProfile,
  'capital-quiet': capitalQuietProfile,
  'fear-greed': fearGreedProfile,
  positioning: positioningProfile
})

/** 一键取配置：认不出就落盘口那套（调用方负责在此之前按角色判断）。 */
export function sessionProfileOf(id: SessionProfileId | undefined): SessionProfile {
  return id === undefined ? sessionOpenProfile : SESSION_PROFILES[id]
}

/** 生肖档 → 用哪一份配置（认不出返回 undefined，调用方据此不走多轮）。 */
export function sessionProfileIdOf(zodiacKey: string | undefined): SessionProfileId | undefined {
  if (zodiacKey === 'scheduledOpen') return 'session-open'
  if (zodiacKey === 'macro-calendar') return 'calendar-event'
  if (zodiacKey === 'market-state') return 'market-state'
  // 未羊：资金面（稳定币＋ETF 净流两个模块 id 同一只羊，读的是同一份资金面快照）。
  if (zodiacKey === 'capital') return 'capital'
  // 寅虎：恐惧贪婪（指数与期权偏斜）。
  if (zodiacKey === 'fear-greed') return 'fear-greed'
  // 戌狗：永续持仓与资金费率（两个模块 id 同一只狗）。
  if (zodiacKey === 'open-interest') return 'positioning'
  return undefined
}

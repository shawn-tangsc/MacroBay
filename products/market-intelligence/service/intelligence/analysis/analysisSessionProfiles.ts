import {
  calendarEventQuestions,
  capitalQuestions,
  sessionOpenQuestions,
  type SessionOpenQuestion,
  type SessionOpenQuestionId
} from './analysisSessionDialoguePrototype'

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
export type SessionProfileId = 'session-open' | 'calendar-event' | 'market-state' | 'fear-greed' | 'positioning' | 'capital'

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
 * 子鼠那套（**市场状态线 2026-12-06 的规格**，六问）：这一拍谁在动、动的性质、跨资产是否同步、
 * 接下来盯什么、怎么做、方向与置信度。
 *
 * 三条口径来自规格与 Chief 的裁定，写在这里免得下一个人改回去：
 * 1. **「读到了但不像任何剧本」是有效结论**，按正常回答写，不按缺口——它回答的是「这一拍不像任何
 *    已知组合」，那是判断，不是没拿到。
 * 2. **六问各自独立**：`watch`（观察点）不与 `sync`（跨资产同步）合成一问，观察点要可判定，合并
 *    会被稀释。详情四段里这两问占同一段（段位只有四个），标签就是「跨资产与观察点」；问题本身
 *    仍各问各的、各切各的读数、各自判失败。
 * 3. **「哪条规则命中、阈值多少」不在这一档**：账本触发读数今天没覆盖市场状态
 *   （`triggerBriefRequired` 只认日历那条线），所以 Q2 里这一项一律写缺口，**不许从读数倒推**。
 *   覆盖到 market-state 之后再开，届时把键名登记进 `analysisTriggerBrief`。
 */
const MARKET_STATE_QUESTIONS: readonly SessionOpenQuestion[] = Object.freeze([
  {
    id: 'move',
    zh: '这一拍谁在动、动了多少？用 15 分钟与 2 小时的收益说清是哪条腿（纳指 / BTC / ETH / 美元 / 黄金）。黄金只有价格、没有收益读数时，说明这一问只能给水平。',
    en: 'What is moving this tick, and by how much? Use the 15-minute and 2-hour returns to say which leg it is (index / BTC / ETH / dollar / gold). If gold has only a price and no return, say this question can only give a level.'
  },
  {
    id: 'nature',
    zh: '这是什么样的动——急动、区间突破，还是读数翻面？用这一问给到的读数之间的关系说性质，并点名依据的那条。三种都要能说：读到了但不像任何剧本也是一句有效结论，按正常回答写，不按缺口。哪条规则被触发、阈值多少不在你这里，写缺口，不许从读数倒推。',
    en: 'What kind of move is this — a spike, a range break, or a reading flip? Judge it from the relations among the readings attached here and name the one you relied on. All three must be sayable; a reading that matches no known combination is a valid conclusion, not a gap. Which rule fired and at what threshold is not available here: write it as a gap, never infer it from the readings.'
  },
  {
    id: 'sync',
    zh: '跨资产是否同步？美元、纳指、BTC、黄金是同向还是背离——先给一句结论，再逐腿给窗口读数。',
    en: 'Is the move cross-asset? Do the dollar, the index, BTC and gold agree or diverge? Give one sentence first, then the window readings leg by leg.'
  },
  {
    id: 'watch',
    zh: '接下来这一拍盯什么？只写下一拍要看的读数，以及「看到什么就改判断」的分界；不预测点位，不编百分比。',
    en: 'What should be watched next tick? Only the readings to watch and the boundary at which the judgement changes; no price targets, no invented percentages.'
  },
  {
    id: 'plan',
    zh: '该怎么做？先一句话说清这一拍的局面，然后另起两行固定写「建议：…」「避免：…」；这两行只写动作，不写数字、百分比或价位。',
    en: 'What should the reader do? One sentence on the setup, then two lines: 建议 and 避免 — actions only, no numbers, percentages or price levels.'
  },
  {
    id: 'chip',
    zh: '只回答一行：方向：偏多/偏空/震荡｜置信度：高/中/低。不要写别的。',
    en: 'One line only: direction and confidence. Nothing else.'
  }
])

/**
 * 每问的 metric 白名单（市场状态线规格 §一）。逐条核过：这些名字在 `analysisModelVocabulary` 里
 * 都有可读名，写错一个就会切出 0 条、变成一句缺口——所以白名单不是随手写的。
 */
const MARKET_STATE_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // Q1 谁在动：两条窗口（15 分钟 / 2 小时）+ 黄金水平（黄金没有收益事实时只能给水平）。
  move: ['price-return-15m', 'price-return-2h', 'dollar-index-return-15m', 'dollar-index-return-1h', 'gold-price-usd-oz'],
  // Q2 性质：靠读数之间的关系判（收益、相对强弱、利率变化），不靠账本。
  nature: ['price-return-15m', 'price-return-2h', 'price-return-8h', 'relative-return-2h', 'dollar-index-return-1h', 'dollar-index-return-4h', 'us-10y-yield-change-1d'],
  // Q3 同步：四条腿两个窗口，才写得出「同向还是背离」。
  sync: ['price-return-15m', 'price-return-2h', 'price-return-24h', 'dollar-index-return-15m', 'dollar-index-return-1h', 'dollar-index-return-24h', 'gold-price-usd-oz', 'relative-return-2h'],
  // Q4 观察点：只带下一拍要看的窗口，不带「性质」那几条（免得写成第二次判性质）。
  watch: ['price-return-24h', 'dollar-index-return-24h', 'relative-return-2h', 'gold-price-usd-oz'],
  plan: [],
  chip: []
})

/** 子鼠每问要的是哪一族读数：切出 0 条时写成具名缺口，不画空段落。 */
const MARKET_STATE_FAMILIES: Readonly<Record<string, SessionQuestionFamily>> = Object.freeze({
  move: { zh: '这一拍的收益读数（15 分钟 / 2 小时）', en: 'the tick return readings (15m / 2h)' },
  nature: { zh: '判断动性质要的读数（收益、相对强弱、利率变化）', en: 'the readings that decide the kind of move (returns, relative strength, rate change)' },
  sync: { zh: '跨资产的窗口读数（美元、纳指、BTC、黄金）', en: 'the cross-asset window readings (dollar, index, BTC, gold)' },
  watch: { zh: '下一拍要看的窗口读数', en: 'the window readings to watch next tick' }
})

function specsOf(
  questions: readonly SessionOpenQuestion[],
  metrics: Readonly<Record<string, readonly string[]>>,
  fatal: readonly string[],
  recentEvents: readonly string[] = [],
  families: Readonly<Record<string, SessionQuestionFamily>> = {}
): readonly SessionQuestionSpec[] {
  return questions.map((question) => {
    const family = families[question.id]
    return {
      id: question.id,
      zh: question.zh,
      en: question.en,
      shape: question.id === 'chip' ? 'chip-line' as const : question.id === 'plan' ? 'prose-plus-two-lines' as const : 'prose' as const,
      fatal: fatal.includes(question.id),
      metrics: metrics[question.id] ?? [],
      ...(recentEvents.includes(question.id) ? { recentEvents: true } : {}),
      ...(family === undefined ? {} : { family })
    }
  })
}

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
      { key: 'judgement' as const, from: ['nature'] as const },
      { key: 'expectation' as const, from: ['sync', 'watch'] as const },
      { key: 'plan' as const, from: ['plan'] as const }
    ] as const
  },
  planQuestionId: 'plan',
  chipQuestionId: 'chip'
  // 账本触发读数今天不覆盖市场状态（`triggerBriefRequired` 只认日历那条线），所以 `triggerBrief`
  // 保持不开：Q2 里「哪条规则命中、阈值多少」写缺口，不许从读数倒推。覆盖到 market-state
  // 之后再开，届时把键名登记进 `analysisTriggerBrief`。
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
 * 寅虎（恐惧贪婪，资金情绪线 2026-12-06 规格）：五问，只有第 1 问（指数读数）是骨架。
 * 时间轴取第 1 问首句：首句要自带「指数 X（档位）· 前值 Y」这一对数。
 */
const FEAR_GREED_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  previous: ['fear-greed-index', 'option-skew-risk-reversal-points', 'option-skew-change-5d-points', 'option-skew-coverage-days'],
  judgement: ['option-skew-risk-reversal-points', 'option-skew-change-5d-points', 'option-skew-coverage-days'],
  expectation: ['price-return-24h', 'price-return-3d', 'funding-rate-percent', 'etf-net-flow-5d-usd', 'etf-net-flow-20d-usd'],
  plan: [],
  chip: []
})
const FEAR_GREED_QUESTIONS: readonly SessionOpenQuestion[] = Object.freeze([
  { id: 'previous', zh: '现在怕到什么程度：指数落在哪一档、比前一份读数变了多少；偏斜这一边保费是多少、近五个日桶往哪边动。分位只有在工具真给出时才念，并说出基数天数。', en: 'How fearful is the tape? Give the index level and band, its change from the previous reading, and the skew premium with its recent direction. Only quote a percentile when the tool provides one, and name the basis.' },
  { id: 'judgement', zh: '为什么这次值得说：是换了档，还是同一个档里动得太猛；点名依据的读数与当时的界线。偏斜说明的是「已经贵了」还是「还没贵」。', en: 'Why does this deserve a word: a band change, or a large move inside the same band? Name the readings and the boundary, and say whether protection is already expensive or still cheap.' },
  { id: 'expectation', zh: '与价格、资金是不是背离（怕但没人卖、贪但钱在撤）；接下来要看到哪个读数变化，才算反转或延续。', en: 'Does it diverge from price and flows — fear without selling, greed with money leaving? Which reading must change to call this a reversal or a continuation?' },
  { id: 'plan', zh: '该怎么做？先用一句话说局面，然后另起两行「建议：…」「避免：…」；这两行只写动作，不写数字、百分比或价位。', en: 'What should the reader do? One sentence on the setup, then two lines: 建议 and 避免 — actions only, no numbers or price levels.' },
  { id: 'chip', zh: '只回答一行：方向：偏多/偏空/震荡｜置信度：高/中/低。不要写别的。', en: 'One line only: direction and confidence. Nothing else.' }
])
export const fearGreedProfile: SessionProfile = Object.freeze({
  id: 'fear-greed',
  questions: specsOf(FEAR_GREED_QUESTIONS, FEAR_GREED_METRICS, ['previous']),
  narrative: {
    labels: 'fear-greed' as const,
    sections: [
      { key: 'previous' as const, from: ['previous'] as const },
      { key: 'judgement' as const, from: ['judgement'] as const },
      { key: 'expectation' as const, from: ['expectation'] as const },
      { key: 'plan' as const, from: ['plan'] as const }
    ] as const
  },
  planQuestionId: 'plan',
  chipQuestionId: 'chip',
  summaryFrom: 'previous'
})

/**
 * 戌狗（永续持仓与资金费率，永续持仓线 2026-12-06 规格）：六问，前两问骨架；
 * 四段标题按它自己的职责（持仓与费率 / 性质与背离 / 接下来盯什么 / 操作建议）。
 */
const POSITIONING_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  previous: ['open-interest-notional-usd', 'open-interest-change-24h-pct'],
  judgement: ['funding-rate-percent', 'positioning-state'],
  transmission: ['price-return-2h', 'price-return-24h'],
  expectation: [],
  plan: [],
  chip: []
})
const POSITIONING_QUESTIONS: readonly SessionOpenQuestion[] = Object.freeze([
  { id: 'previous', zh: '这一拍持仓是加还是减？分别给 BTC、ETH 的持仓名义额与 24 小时变化，再说清增减发生在哪一边（多头减仓，还是空头在堆）；指标本身判不了就直说判不了。', en: 'Is open interest building or fading? Give BTC and ETH notional open interest and its 24-hour change, then say which side moved; if the reading cannot tell, say so.' },
  { id: 'judgement', zh: '费率现在什么状态？分别给 BTC、ETH 的资金费率，说清正负、谁付钱给谁、相对常见的 0.01%/8 小时是紧还是松；再与持仓同向还是背离。引用组合态档位时必须同时给出持仓与费率两个数。', en: 'What state is funding in? Give both funding rates, the sign, who pays whom, whether that is tight or loose against the usual level, and whether it agrees with open interest. A combined state must quote both numbers.' },
  { id: 'transmission', zh: '持仓与费率，跟价格是同向还是背离？用 2 小时与 24 小时价格收益对照持仓 24 小时变化和费率方向；不要描述整盘行情。', en: 'Do open interest and funding agree with price? Compare the 2-hour and 24-hour returns with the open-interest change and the funding direction; do not describe the whole tape.' },
  { id: 'expectation', zh: '接下来盯什么？只写下一拍与下一次结算要看的二三条读数与条件（持仓是否继续缩、费率是否回正或继续走负），以及什么情况说明这次判断失效；不预测点位、不写具体时刻。', en: 'What to watch next? Two or three readings and conditions for the next tick and the next settlement, plus what would invalidate the call; no price targets and no timestamps.' },
  { id: 'plan', zh: '该怎么做？先用一句话说局面，然后另起两行「建议：…」「避免：…」；只写动作，不写数字、百分比或价位。', en: 'What should the reader do? One sentence on the setup, then two lines: 建议 and 避免 — actions only, no numbers or price levels.' },
  { id: 'chip', zh: '只回答一行：方向：偏多/偏空/震荡｜置信度：高/中/低。不要写别的。', en: 'One line only: direction and confidence. Nothing else.' }
])
export const positioningProfile: SessionProfile = Object.freeze({
  id: 'positioning',
  questions: specsOf(POSITIONING_QUESTIONS, POSITIONING_METRICS, ['previous', 'judgement']),
  narrative: {
    labels: 'positioning' as const,
    sections: [
      { key: 'previous' as const, from: ['previous'] as const },
      { key: 'judgement' as const, from: ['judgement', 'transmission'] as const },
      { key: 'expectation' as const, from: ['expectation'] as const },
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

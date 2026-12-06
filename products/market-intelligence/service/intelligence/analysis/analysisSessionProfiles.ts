import {
  calendarEventQuestions,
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
export type SessionProfileId = 'session-open' | 'calendar-event' | 'market-state'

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
    labels: 'session-open' | 'calendar-event'
    sections: readonly Readonly<{
      key: 'previous' | 'judgement' | 'expectation' | 'plan'
      from: readonly SessionOpenQuestionId[]
    }>[]
  }>
  /** 动作段（建议/避免）与芯片分别取哪一问。 */
  planQuestionId: SessionOpenQuestionId
  chipQuestionId: SessionOpenQuestionId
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
 * 子鼠那套（**首版，等市场状态线的规格回来替换问题文本与白名单**）：
 * 按它的 skill 职责来——这一拍谁在动、动的性质、哪些读数支撑、跨资产是否同步、接下来盯什么、怎么做。
 */
const MARKET_STATE_QUESTIONS: readonly SessionOpenQuestion[] = Object.freeze([
  { id: 'previous', zh: '这一拍是谁在动？先用一句说清哪个标的在动（BTC / ETH / 纳指 / 美元 / 黄金），动多少；只用 15 分钟与 2 小时的读数。', en: 'Which leg is moving this tick, and by how much? Use only the 15-minute and 2-hour readings.' },
  { id: 'judgement', zh: '这是什么样的动？急动、突破区间，还是读数翻面（例如强弱互换、美元与风险资产同向）？一句话说清性质，并点名依据的读数。', en: 'What kind of move is it — a spike, a range break, or a flip in the readings? Name the readings behind it.' },
  { id: 'expectation', zh: '跨资产是否同步？美元、纳指、BTC 是同向还是背离；用 15 分钟 / 1 小时 / 24 小时的读数说清。', en: 'Is the move cross-asset? Say whether the dollar, the index and BTC agree or diverge, with their readings.' },
  { id: 'pricing', zh: '接下来该盯什么？只写下一拍要看的读数与阈值（穿到哪里就要改判断），不预测点位。', en: 'What should be watched next? Name the readings and thresholds that would change the call; no price targets.' },
  { id: 'plan', zh: '该怎么做？先用一句话说这一拍的打法，然后另起两行「建议：…」「避免：…」；这两行只写动作，不写数字、百分比或价位。', en: 'What should the reader do? One sentence, then two lines: 建议 and 避免 — actions only, no numbers.' },
  { id: 'chip', zh: '只回答一行：方向：偏多/偏空/震荡｜置信度：高/中/低。不要写别的。', en: 'One line only: direction and confidence. Nothing else.' }
])

const MARKET_STATE_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  previous: ['price-return-15m', 'price-return-2h', 'dollar-index-return-15m', 'dollar-index-return-1h'],
  judgement: ['price-return-15m', 'price-return-2h', 'price-return-8h', 'relative-return-2h', 'dollar-index-return-1h', 'dollar-index-return-4h'],
  expectation: ['price-return-15m', 'price-return-2h', 'dollar-index-return-15m', 'dollar-index-return-1h', 'dollar-index-return-24h', 'gold-price-usd-oz'],
  pricing: ['price-return-24h', 'dollar-index-return-24h', 'relative-return-2h'],
  plan: [],
  chip: []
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
  questions: specsOf(MARKET_STATE_QUESTIONS, MARKET_STATE_METRICS, ['previous', 'judgement']),
  narrative: {
    labels: 'session-open' as const,
    sections: [
      { key: 'previous' as const, from: ['previous'] as const },
      { key: 'judgement' as const, from: ['judgement'] as const },
      { key: 'expectation' as const, from: ['expectation', 'pricing'] as const },
      { key: 'plan' as const, from: ['plan'] as const }
    ] as const
  },
  planQuestionId: 'plan',
  chipQuestionId: 'chip'
})

export const SESSION_PROFILES: Readonly<Record<SessionProfileId, SessionProfile>> = Object.freeze({
  'session-open': sessionOpenProfile,
  'calendar-event': calendarEventProfile,
  'market-state': marketStateProfile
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
  return undefined
}

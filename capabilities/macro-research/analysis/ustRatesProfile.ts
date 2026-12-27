/**
 * 辰龙「宏观解读」（`ust-rates` 档）自己的五问 + 可选 `postCard` 问。
 *
 * 五问之后接可选观点卡问（平台 `postCard` 约定）：回答观点卡正文＝决定送、只写「不送」＝不送；
 * 不进入读者正文、非 fatal、metrics 为空；送不送由模型自判，收不收由巳蛇初读判。
 *
 * 用户 2026-12-25 定：辰龙的宏观解读单独成档，不再套用丑牛发布解读（`calendarEventQuestions`）
 * 的题与外壳；宏观本身没有多空方向，偏多/偏空只是对某类资产（BTC/ETH/美股）的判断，且可
 * 「暂不判断 / 信号冲突」，所以不设单独的「方向芯片」问（`chipQuestionId` 不设，不生成 direction）。
 * 给读者看的是一份 200–300 字的短判断（结论 / 为什么 / 已定价多少 / 什么情况推翻 /
 * 接下来看什么怎么做），五个问题正是这份短判断的骨架。内部七问只当检查表，不上屏。
 *
 * 数据来源：冻结快照里已有的读数（美债曲线、政策路径、美元/黄金、丑牛日历事实：实际/预期/前值、
 * 重要性、发布时刻）按问题带进切片；工具仍可按需现取。丑牛的日历事实在这里注入，模型不再空手答。
 */
import { specsOf } from '@capabilities/shared-contracts'
import type { SessionOpenQuestion, SessionProfile } from '@capabilities/shared-contracts'

const macroReadQuestions: readonly SessionOpenQuestion[] = Object.freeze([
  Object.freeze({
    id: 'conclusion',
    zh: '用一句话给判断：先说宏观状态（利率/政策/通胀怎么变），再说这对 BTC/ETH/美股等风险资产偏多、偏空、震荡还是暂不判断，置信度高/中/低，管到什么时候（如未来几天/到下次 FOMC）；没把握就写暂不判断，不硬给方向。不超过 50 字。这一问只写这一句判断，不写缺口、不写数据截至；缺口由系统按缺失读数单独展示，不要写进任何一问的正文。',
    en: 'Give the call in one sentence: first state the macro picture (how rates / policy / inflation are moving), then whether that is bullish, bearish, range-bound, or undecided for risk assets such as BTC/ETH/US equities, with high/medium/low confidence and how long it holds (e.g. the next few days / until the next FOMC). Write "undecided" without forcing a direction when unsure. No more than 50 Chinese characters (about 30 English words). This question is only the call: no gap sentence and no data-as-of line here; gaps are shown separately by the system from missing readings, so do not put them in any answer.'
  }),
  Object.freeze({
    id: 'why',
    zh: '一到两句说明为什么：驱动是数据意外（实际 vs 预期/前值）还是政策重定价；只写 2–3 个关键数字。不要背景铺陈。',
    en: 'In one or two sentences explain why: is the driver a data surprise (actual vs consensus/previous) or policy repricing? Use only 2–3 key numbers. No background narration.'
  }),
  Object.freeze({
    id: 'pricing',
    zh: '一到两句说市场已经定价了多少：政策概率 / 期望水平 / SEP，或利率的一年位置（分位），加最关键的一个 24 小时变化；不要罗列全部分布。',
    en: 'In one or two sentences say how much the market has priced: policy probability / expected level / SEP, or where rates sit in their one-year range (percentile), plus the single most important 24-hour change. Do not list the whole distribution.'
  }),
  Object.freeze({
    id: 'invalidation',
    zh: '一到两句：什么读数或事件会推翻这个判断（具体数据名、读数或阈值）；不写空话。',
    en: 'In one or two sentences: what reading or event would invalidate this call (a specific data release, reading, or threshold)? No vague statements.'
  }),
  Object.freeze({
    id: 'plan',
    zh: '接下来看什么、怎么做：先用一句说下一个要看的发布 / 会议 / 读数；另起两行『建议：…』『避免：…』（只写动作、不写数字或价位）；最后一行写『数据截至：…』；不要写别的。不要写缺口句，缺口由系统按缺失读数单独展示。',
    outputContract: '',
    en: 'What to watch next and what to do: first one sentence naming the next release / meeting / reading; then two separate lines "Suggested: ..." and "Avoid: ..." (actions only, no numbers or price levels); end with one line "Data as of: ..."; nothing else. Do not write a gap sentence; gaps are shown separately by the system from missing readings.'
  }),
  Object.freeze({
    id: 'postCard',
    shape: 'prose',
    zh: '可选观点卡（postCard）：这一问不进入给读者看的五段正文，而是另写给观点池的一张观点卡。写观点卡正文＝存在＝决定送；写「不送」＝不送；不写、留空或失败也按不送处理。只有以下六条同时满足才送，宁缺毋滥，缺一条就不送：① 有明确判断（方向 / 风险 / 动作）并说清管到什么时候（期限、催化或关键位）；② 2–4 个可核读数带截至时刻与出处（工具 / 来源名），照原精度；③ 写明失效条件 / 什么算看错（哪个读数越过哪条线、或哪件事发生）；④ 影响面至少到 BTC / ETH 或美股 / 宏观级，或正在发生具体大风险 / 大机会；⑤ 与上次比有变化 / 新催化 / 反常识（利率 / 政策 / 通胀的判断变了、驱动变了）；⑥ 读者今天可能因此动钱 / 防亏 / 改判断。不送：例行「震荡 / 轻仓等确认」、没有方向或没有失效条件、只复述读数 / 刚公布数据 / 日报式更新、单币种小币 / 小众事件、与上次同判断且无变化。决定送时直接写观点卡正文（约 300 字，五件：一句判断 + 管到什么时候；2–4 个关键读数带截至时刻与出处；失效条件 / 关键位；接下来盯什么验证；来源，署名「辰龙 · 观潮利率观察」），不要写成 JSON 或加字段名，不要复述整篇宏观解读。不写研报套话、不堆表格、不冒充分析师本人持仓 / 身份、不把预测写成事实、不露内部 runId、记录 id、快照哈希、模型名。只查形状，不设字数 / 措辞门禁；收不收由巳蛇初读判（不豁免、不直通、不自动发）。',
    en: 'Optional view card (postCard): this question is not part of the five reader-facing sections; it is a separate card written for the view pool. Writing the card body = the field is present = you decide to send; writing only "不送" = not sending; omitting it, leaving it empty, or a failed answer also means not sending. Send only when all six conditions hold; prefer nothing over a weak card; if any one is missing, do not send: (1) a clear call (direction / risk / action) with how long it holds (horizon, catalyst, or key level); (2) 2–4 verifiable readings with as-of time and source (tool / source name), at original precision; (3) an invalidation condition / what would prove it wrong (which reading crosses which line, or what happens); (4) scope at least BTC / ETH or US equities / macro level, or a specific major risk / opportunity unfolding; (5) a change from last time / new catalyst / counter-intuitive point (the rates / policy / inflation call or driver changed); (6) a reader may act with money / avoid a loss / change their view today because of it. Do not send: routine range-bound / light position and wait for confirmation, no direction or no invalidation, merely repeating readings / just-released data / daily-style updates, a single small-cap coin / niche event, or the same call as last time with no change. If sending, write the card body directly (about 300 Chinese characters; five parts: one call + how long it holds; 2–4 key readings with as-of time and source; invalidation / key level; what to watch next; source, signed "辰龙 · 观潮利率观察"), do not write JSON or add field names, and do not repeat the whole macro reading. Do not write research-report boilerplate, do not dump tables, do not impersonate the analyst or claim personal positions, do not present a forecast as fact, and do not expose internal runId, record id, snapshot hash, or model name. Only shape is checked; there is no word-count or wording gate; the news editor initial review decides whether to accept (no exemption, no direct pass, no auto-publish).'
  })
])

const YIELD_METRICS = [
  'us-10y-yield', 'us-10y-yield-change-1d', 'us-2y-yield', 'us-2y-yield-change-1d',
  'us-10y-real-yield', 'us-10y-real-yield-change-1d',
  'us-10y-breakeven-inflation', 'us-10y-breakeven-inflation-change-1d', 'us-10y-2y-term-spread'
] as const
const POLICY_METRICS = [
  'policy-next-meeting-date', 'policy-implied-probability', 'policy-implied-probability-change-24h',
  'policy-expectation-change-24h', 'policy-target-range', 'policy-sep-median-path',
  'policy-sep-median-current-year', 'policy-last-decision-vote'
] as const
/** 丑牛日历事实（发布数据都从这里来，没有就不编）。 */
const CALENDAR_METRICS = [
  'event-name', 'importance', 'lifecycle-state', 'scheduled-date', 'scheduled-at',
  'actual', 'consensus', 'previous', 'surprise'
] as const
const MACRO_READ_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  conclusion: Object.freeze([...YIELD_METRICS, ...POLICY_METRICS, 'dollar-index-level', 'dollar-index-return-24h', 'gold-price-usd-oz', 'gold-return-24h']),
  why: Object.freeze([...YIELD_METRICS, ...CALENDAR_METRICS]),
  pricing: Object.freeze([...POLICY_METRICS, ...YIELD_METRICS]),
  invalidation: Object.freeze([...YIELD_METRICS, ...POLICY_METRICS]),
  plan: Object.freeze([...CALENDAR_METRICS, 'policy-next-meeting-date'])
})

export const ustRatesProfile: SessionProfile = Object.freeze({
  dragonSectionOrder: ['surprise', 'structure', 'marginal', 'pricing', 'transmission', 'invalidation'] as const,
  id: 'ust-rates',
  questions: specsOf(macroReadQuestions, MACRO_READ_METRICS, ['conclusion'], [], {}),
  readerTimeCutoff: true,
  narrative: {
    labels: 'ust-rates' as const,
    sections: [
      { key: 'previous' as const, from: ['conclusion'] as const },
      { key: 'judgement' as const, from: ['why'] as const },
      { key: 'expectation' as const, from: ['pricing', 'invalidation'] as const },
      { key: 'plan' as const, from: ['plan'] as const }
    ] as const
  },
  planQuestionId: 'plan',
  summaryFrom: 'conclusion',
  /** 六段记录按本档取：意外←why、定价←pricing、失效←invalidation（旧发布解读沿用全局映射）。 */
  dragonSectionSources: Object.freeze({ surprise: 'why', pricing: 'pricing', invalidation: 'invalidation' }),
  /** 宏观本身没有多空方向：不设独立方向问，不生成 direction / judged 字段。 */
  triggerBrief: true,
  triggerBriefQuestionIds: ['conclusion', 'why'] as const
})

/** 本档记录四段的显示名（读者短判断的顺序：结论 / 为什么 / 已定价与推翻 / 接下来怎么做）。 */
export const ustRatesNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '结论', judgement: '为什么', expectation: '已定价多少与什么情况推翻', plan: '接下来看什么、怎么做' }),
  'en-US': Object.freeze({ previous: 'Conclusion', judgement: 'Why', expectation: 'Pricing and what would invalidate it', plan: 'What to watch and what to do' })
})

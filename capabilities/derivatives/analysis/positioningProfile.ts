/**
 * 永续持仓（戌狗）一份配置（A5：2026-12-20 从产品 `analysisSessionProfiles.positioning.ts`
 * 迁入本包 `analysis/`）。
 *
 * 只依赖共享契约（题面形状、白名单映射）；产品旧路径保留转发壳。
 */
import type { SessionOpenQuestion, SessionProfile } from '@capabilities/shared-contracts'
import { specsOf } from '@capabilities/shared-contracts'
const POSITIONING_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // 持仓 × 价格：两个数缺一个就判不出「谁在推」（价涨+持仓增＝新多，价跌+持仓增＝新空）。
  // 合约拥挤度四条读数（2026-12-07 用户拍板、架构师定条件）只进这一问：
  // 多空比三条回答「谁在加」，最密带四条回答「筹码堆在哪、现价在上还是下」。
  previous: [
    'open-interest-notional-usd', 'open-interest-change-24h-pct', 'price-return-24h',
    'long-short-ratio-top-position', 'long-short-ratio-top-account', 'long-short-ratio-all-account',
    'footprint-densest-low-usd', 'footprint-densest-high-usd',
    'footprint-densest-share-percent', 'footprint-densest-distance-pct'
  ],
  // 只讲费率：与持仓同向/背离归第一段，这里不引持仓；但费率×价格那一支在这里，用同一个 24 小时窗口。
  judgement: ['funding-rate-percent', 'positioning-state', 'price-return-24h'],
  // 环境三块：资金面（稳定币 + ETF 净流）、宏观（最近一场已登记发布的时刻）、情绪（档位）。
  transmission: ['change-1d-usd', 'etf-net-flow-usd', 'event-name', 'scheduled-at', 'fear-greed-band'],
  expectation: [],
  plan: [],
  chip: []
})
const POSITIONING_QUESTIONS: readonly SessionOpenQuestion[] = Object.freeze([
  { id: 'previous', zh: '近 24 小时，持仓是加还是在减、价格是涨还是跌？说「谁在加」时只许用大户持仓比下结论，大户账户比与全市场账户比只在方向相反时并列，否则不提；说「筹码堆在哪」时只报到带在哪、占窗口成交比例多少、现价比它高还是低多少，不报明细与单档买卖拆分。每个数按给到的原样精度写：持仓名义额、24 小时变化、24 小时价格收益、三条多空比都照抄给到的位数，不凑整、不补 0、不把三条平均成一个数。BTC、ETH 各说一句：持仓名义额与 24 小时变化，配上 24 小时价格收益；然后按四象限说清这波是谁在推——价涨且持仓增＝新多进场；价涨且持仓减＝空头回补，涨得虚；价跌且持仓增＝新空进场；价跌且持仓减＝多头被清。两个资产不在同一象限就分两段说，不许取平均，也不许用「两者整体」一句话代替；只有落在同一象限才允许并成一句。持仓或价格任一没读到，就说这一段判不了，不许拿另一条腿顶。', en: 'Over the last 24 hours, is open interest building or fading and which way did price go? One line each for BTC and ETH: notional open interest with its 24-hour change, next to the 24-hour return. When naming who is adding, judge from the top-trader position ratio only; mention the top-account and all-account ratios only when they point the other way. For where the chips sit, report only the band, its share of window volume, and how far above or below it price is — no per-bar detail, no buy/sell split. Write each number at the precision it is given: notional open interest, the 24-hour change, the 24-hour return and all three ratios — no rounding, no padding zeros, never averaged into one number. Then name the quadrant: price up with open interest up is new longs; price up with open interest down is short covering that may not hold; price down with open interest up is new shorts; price down with open interest down is longs being flushed. Say it in two sections when the two differ — never averaged, never folded into one "overall" sentence; they may share one sentence only when they fall in the same quadrant. With either reading missing, say this section cannot be judged instead of standing in.' },
  { id: 'judgement', zh: '费率现在什么状态？分别给 BTC、ETH 的资金费率与符号，说清谁付钱给谁；费率值必须带符号、按给到的原样精度写——0.000178% 不许写成 0% 或 0.00%，正负丢了这句话就没意义；再说这一段费率是在往上抬还是往下落、相对它自己最近的几个结算点是紧还是松——只用「偏紧／偏松／接近拥挤」这类定性说法，不写基准数值，也不引用外部常见水平；并用同一个 24 小时窗口的价格收益说一句：费率与价格是同向还是背离。两个资产的费率方向不一致就分开说。', en: 'What state is funding in? Give both rates and their signs, and who pays whom. Write each rate at the precision it is given, with its sign: 0.000178% must never become 0% or 0.00% — drop the sign and the sentence says nothing. Then say whether funding is rising or falling and whether it is tight or loose against its own recent settlements — qualitatively only (tight, loose, near crowded), with no benchmark numbers and no outside typical level; and using the same 24-hour price return, say whether funding and price agree or diverge. Split the two assets when they point different ways.' },
  { id: 'transmission', zh: '环境现在是配合还是不配合？三句各说一件事，只用这次给到的读数：①资金面——稳定币最近一个完整 UTC 日的净流方向，以及 BTC、ETH 现货 ETF 最近一个交易日的净流方向；②宏观——这次给到的日历读数里，时刻最近的一场发布是什么、几点（只点名，不判断好坏）；③情绪——恐惧贪婪是不是处在极值档，不是就直说不是。只说方向，不报金额。哪一块这次没读到就写「资金面这次没拿到」这样的具名缺口，不许拿别块顶；配合度由这一档自己判，但不替资金面、宏观、情绪各自下判断。', en: 'Does the backdrop help or not? Three sentences, one each, using only the readings attached here: (1) capital — the direction of the stablecoin net flow over the last complete UTC day and of the BTC and ETH spot ETF net flow on their latest trading day; (2) macro — the nearest scheduled release among the calendar readings here, naming it and its time (what and when only, no judgement); (3) sentiment — whether the fear-and-greed band is at an extreme, and say plainly when it is not. Directions only, no amounts. Name the block that was not read instead of standing in with another; the overall fit is your call, but do not rule separately on capital, macro or sentiment.' },
  { id: 'expectation', zh: '接下来盯什么？只写下一拍与下一次结算要看的二三条读数与条件（持仓是否继续缩、费率是否回正或继续走负），以及什么情况说明这次判断失效；不预测点位、不写具体时刻。', en: 'What to watch next? Two or three readings and conditions for the next tick and the next settlement, plus what would invalidate the call; no price targets and no timestamps.' },
  { id: 'plan', zh: '该怎么做？先用一句话说局面，然后另起两行「建议：…」「避免：…」；只写动作，不写数字、百分比或价位。', en: 'What should the reader do? One sentence on the setup, then two lines: 建议 and 避免 — actions only, no numbers or price levels.' },
  { id: 'chip', zh: '只回答一行：方向：偏多/偏空/震荡。不要写别的。', en: 'One line only: direction and confidence. Nothing else.' }
])
/**
 * 戌狗的四段标题（用户 2026-12-07 定稿）：持仓与价格 / 费率与拥挤 / 环境与接下来盯什么 / 操作建议。
 *
 * 2026-12-21 B4-3 领域规则回能力线：原定义在产品 `analysisSessionDialoguePrototype`，
 * 本能力包补一份同字声明（产品旧定义待殿开发删壳/改为引用本入口）。与盘口那套不同：
 * 持仓看 24 小时变化、费率看结算点到下一个，第一段开头要答「谁在推」。
 */
export const positioningNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '持仓与价格', judgement: '费率与拥挤', expectation: '环境与接下来盯什么', plan: '操作建议' }),
  'en-US': Object.freeze({ previous: 'Open interest and price', judgement: 'Funding and crowding', expectation: 'Backdrop and what to watch', plan: 'What to do' })
})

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

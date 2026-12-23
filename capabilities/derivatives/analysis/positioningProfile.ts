/**
 * 永续持仓（戌狗）一份配置（A5：2026-12-20 从产品 `analysisSessionProfiles.positioning.ts`
 * 迁入本包 `analysis/`；2026-12-24 按新输出口径重排）。
 *
 * 2026-12-24 起输出四块：**建议 → 依据（仓位状态）→ 要盯的三件事 → 什么情况下改口**。
 * - 不再有「方向问」（原 `chip`）；仓位状态词（新多 / 空头回补 / 新空 / 多头被清 / 判不出）
 *   由代码按 `open-interest-change-24h-pct` × `price-return-24h` 算，见 `positioningJudgement.ts`；
 * - 不再有独立的「操作建议（建议 / 避免）」问（原 `plan` 两行模板）；`plan` 这一段现在装
 *   「什么情况下改口」，形状是散文，不是两行动作；
 * - 环境三件套（资金面 / 宏观 / 情绪）整题删除：不判、不引用、不替它们下结论。
 *
 * 只依赖共享契约（题面形状、白名单映射）；产品旧路径保留转发壳。
 */
import type { SessionOpenQuestion, SessionProfile } from '@capabilities/shared-contracts'
import { specsOf } from '@capabilities/shared-contracts'
import { DERIVATIVES_ANALYSIS_FACT_METRIC_LIST } from '../contracts/derivativesAnalysisExtras'

/** 推荐的读数白名单：建议 / 依据 / 盯数三问共用同一组杠杆面读数，两个资产各一份。 */
const POSITIONING_READING_METRICS: readonly string[] = Object.freeze([
  'open-interest-notional-usd', 'open-interest-change-24h-pct', 'price-return-24h',
  'funding-rate-percent',
  'long-short-ratio-top-position', 'long-short-ratio-top-account', 'long-short-ratio-all-account',
  'footprint-densest-low-usd', 'footprint-densest-high-usd',
  'footprint-densest-share-percent', 'footprint-densest-distance-pct',
  // X4（2026-12-24 已进分析快照）：结算前预估费率 / 下次结算 / 基差、强平带估算、三组分位。
  ...DERIVATIVES_ANALYSIS_FACT_METRIC_LIST
])

const POSITIONING_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // 四块输出：previous = 建议、judgement = 依据（仓位状态）、expectation = 要盯的三件事、
  // plan = 什么情况下改口。改口条件引用前面已给的读数，不再新带数据。
  previous: POSITIONING_READING_METRICS,
  judgement: POSITIONING_READING_METRICS,
  expectation: POSITIONING_READING_METRICS,
  plan: []
})

const POSITIONING_QUESTIONS: readonly SessionOpenQuestion[] = Object.freeze([
  {
    id: 'previous',
    zh: '第一段给**建议**，第一句就是动作句：按仓位状态说现在该不该追（别追多 / 别追空）、手里有单怎么做（降杠杆 / 收紧止损 / 减仓 / 别加仓）、空仓等什么（等 OI 转减 / 等结算 / 等被清完）。只写动作句，**不写行情方向词**（看多 / 看空 / 震荡 / 偏多 / 偏空），不写目标价、点位预测、收益或胜率承诺；有单 / 空仓分开给。引用价位只许引用这次给到的已发生带或已发生价位（如最近强平带上下沿、本桶开盘）。BTC、ETH 不在同一象限就分开给，不许取平均、不许用「两者整体」一句话代替。说「谁在加」时只许用大户持仓比下结论，大户账户比与全市场账户比只在方向与大户持仓比相反时并列，否则不提；三条多空比不许平均成一个数。每个数按给到的原样精度写：持仓名义额、24 小时变化、24 小时价格收益、三条多空比都照抄给到的位数，不凑整、不补 0。费率必须带符号、按给到的原样精度写——0.000178% 不许写成 0% 或 0.00%，正负丢了这句话就没意义。强平带是估算，只能写「估算 · 非交易所强平数据」。持仓或价格任一没读到，就说这次判不了、缺哪条，不做建议。',
    en: 'First section is the **advice**: the very first sentence is an action sentence. By position state, say whether to chase now (do not chase longs / do not chase shorts), what holders should do (cut leverage / tighten stops / reduce / do not add), and what flat readers wait for (OI turning down / the settlement / the flush finishing). Action sentences only: **no market-direction words** (bullish, bearish, range, leaning long, leaning short), no price targets, no point predictions, no return or win-rate promises; state holders and flat readers separately. Any price level cited must be a band or level already given here (nearest liquidation band edge, this bucket\'s open). Say it separately for BTC and ETH when they are not in the same quadrant; never average them, never fold them into one "overall" sentence. When naming who is adding, judge from the top-trader position ratio only; mention the top-account and all-account ratios only when they point the other way; never average the three into one number. Write each number at the precision it is given: notional open interest, the 24-hour change, the 24-hour return and all three ratios — no rounding, no padding zeros. Funding must keep its sign and precision: 0.000178% must never become 0% or 0.00%. Liquidation bands are estimates: always write "estimate, not exchange liquidation data". If open interest or price is missing, say this cannot be judged, name the missing leg, and give no advice.'
  },
  {
    id: 'judgement',
    zh: '第二段写**依据（仓位状态）**：先说仓位状态是哪一档（新多 / 空头回补 / 新空 / 多头被清；判不出就写缺哪条），再给支撑它的数。BTC、ETH 各说一句：24 小时持仓名义额与 24 小时变化，配上 24 小时价格收益——价涨且持仓增＝新多进场；价涨且持仓减＝空头回补，涨得虚；价跌且持仓增＝新空进场；价跌且持仓减＝多头被清。再说资金费率：带符号与量级，说清谁付钱给谁，相对它自己最近的几个结算点是偏紧 / 偏松 / 接近拥挤（只用定性说法，不写外部常见水平），并用同一个 24 小时窗口的价格收益说一句费率与价格是同向还是背离。最后说「谁在加」与「筹码堆在哪」：谁在加只用大户持仓比，另两条只在方向相反时并列；筹码只报最密带在哪、占窗口成交比例多少、现价比它高还是低多少，不报逐档明细和单档买卖拆分。每个数照抄给到的位数，不凑整、不补 0、不把三条平均成一个数；费率 0.000178% 不许写成 0%。两个资产不在同一象限就分两段写，不许取平均。持仓或价格任一没读到，就说这一段判不了，不许拿另一条腿顶。',
    en: 'Second section is the **basis (position state)**: name the state first (new longs / short covering / new shorts / longs flushed; when it cannot be judged, name the missing leg), then give the numbers behind it. One line each for BTC and ETH: notional open interest with its 24-hour change, next to the 24-hour return — price up with open interest up is new longs; price up with open interest down is short covering that may not hold; price down with open interest up is new shorts; price down with open interest down is longs being flushed. Then funding: sign and magnitude, who pays whom, and whether it is tight, loose or near crowded against its own recent settlements (qualitative only, no outside typical level); use the same 24-hour price return to say whether funding and price agree or diverge. Finally who is adding and where the chips sit: who is adding comes from the top-trader position ratio only; the other two ratios appear only when they point the other way; for the band report only where it sits, its share of window volume, and how far above or below it price is — no per-bar detail, no buy/sell split. Copy every number at the precision it is given, no rounding, no padding zeros, never averaged; 0.000178% must never become 0%. Two assets in different quadrants are written as two sections. With either reading missing, say this section cannot be judged instead of standing in.'
  },
  {
    id: 'expectation',
    zh: '第三段列**要盯的三件事**：每条都必须带数、距离、时间，不能写「下一拍看什么」这类空话。可用的是：① 下一次资金费率结算（几点 UTC；这次给到结算时刻就写，没给就写缺这一条）；② 持仓与价格（哪个读数、越过哪条阈值）；③ 最密带 / 强平带（带在哪、距现价多少、带厚多少，强平带标「估算 · 非交易所强平数据」）。只用这次给到的读数：这次没给到的（如结算前预估费率、强平带距离/带厚、分位）就写缺哪条、具名原因，不许编数字和时刻。BTC、ETH 分开说；不同资产各说各的三条。',
    en: 'Third section lists the **three things to watch**: every item carries a number, a distance and a time; never vague "what to watch next". What you may use: (1) the next funding settlement (the UTC time; write it when given, otherwise name this leg as missing); (2) open interest and price (which reading, which threshold); (3) the densest band / liquidation band (where it sits, how far from price, how thick; mark liquidation bands as "estimate, not exchange liquidation data"). Only readings given here: anything not supplied (pre-settlement funding estimate, liquidation band distance/thickness, percentiles) is written as a named gap with its reason — never invent a number or a time. Say it separately for BTC and ETH; each asset gets its own three items.'
  },
  {
    id: 'plan',
    shape: 'prose',
    zh: '第四段写**什么情况下改口**：给可核对的条件——哪个读数、越过哪条阈 / 线、往哪边、什么时候作数（例：OI 4h 转减 ≤ −1.5% 且价格收回本桶开盘；费率回到中性区 ≤ 0.015%）。只写这种可核查的条件，**不要写「建议：…」「避免：…」两行模板**，不要写点位预测。每条条件要与前面引用过的读数键、阈值方向对得上；数据缺到判不出时，写清要等哪条读数回来再重评。',
    en: 'Fourth section is **when the call changes**: give checkable conditions — which reading, crosses which threshold or line, in which direction, and when it counts (for example: 4h open interest turns down by 1.5% or more and price recovers above this bucket\'s open; funding returns to the neutral band at or below 0.015%). Write only such checkable conditions; **never the two-line "advice / avoid" template**, and no price targets. Every condition must use a reading key and threshold direction already cited above; when the data is too incomplete to judge, say which reading must come back before re-judging.'
  }
])

/**
 * 戌狗的四段标题（2026-12-24 新输出定稿）：建议 / 依据 / 要盯的三件事 / 什么情况下改口。
 *
 * 2026-12-21 B4-3 领域规则回能力线；这段是记录层缺段句与题面共用的同一处声明。
 */
export const positioningNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '建议', judgement: '依据', expectation: '要盯的三件事', plan: '什么情况下改口' }),
  'en-US': Object.freeze({ previous: 'Advice', judgement: 'Evidence', expectation: 'Three things to watch', plan: 'When to change the call' })
})

export const positioningProfile: SessionProfile = Object.freeze({
  id: 'positioning',
  // `subjects`：只许引用 BTC / ETH——同一族 metric 还有代币化纳指（QQQUSDT）。
  questions: specsOf(POSITIONING_QUESTIONS, POSITIONING_METRICS, ['previous', 'judgement'], [], {}, {
    previous: ['BTC', 'ETH'],
    judgement: ['BTC', 'ETH'],
    expectation: ['BTC', 'ETH']
  }),
  narrative: {
    labels: 'positioning' as const,
    sections: [
      { key: 'previous' as const, from: ['previous'] as const },
      { key: 'judgement' as const, from: ['judgement'] as const },
      { key: 'expectation' as const, from: ['expectation'] as const },
      { key: 'plan' as const, from: ['plan'] as const }
    ] as const
  },
  // 没有方向问、没有「建议 / 避免」两行动作问：两个 id 都不声明（平台可选契约）。
  summaryFrom: 'previous'
})

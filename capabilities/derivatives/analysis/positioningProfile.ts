/**
 * 永续持仓（戌狗）一份配置（A5：2026-12-20 从产品 `analysisSessionProfiles.positioning.ts`
 * 迁入本包 `analysis/`；2026-12-25 按行业标准改为三问、单段正文）。
 *
 * 后台三问，只有最后一问给客户看；三问之后另有可选观点卡问 `postCard`（不进展示段）：
 * - `reasoning`（仓位在说什么，内部，不展示）：BTC/ETH 各在哪一档、这次快照里真正有信息量的是哪条事实；
 * - `invalidation`（最近的风险在哪，内部，不展示）：先出事的位置/时点/距离、什么情况说明判断错了；
 * - `report`（写给客户的一段话，唯一展示）：一段自然语言即时备注，不套小标题、不规定条数、
 *   不每个资产凑三条；风平浪静时一句话就够。
 * - `postCard`（可选观点卡，非 fatal，不展示）：回答观点卡正文＝决定送进观点池；回答「不送」或留空＝不送。
 *
 * 仓位状态词（新多 / 空头回补 / 新空 / 多头被清 / 判不出）仍由代码按
 * `open-interest-change-24h-pct` × `price-return-24h` 算，见 `positioningJudgement.ts`。
 * 环境三件套（资金面 / 宏观 / 情绪）不判、不引用、不替它们下结论。
 * 只依赖共享契约（题面形状、白名单映射、单段 narrative）。
 */
import type { SessionOpenQuestion, SessionProfile } from '@capabilities/shared-contracts'
import { specsOf } from '@capabilities/shared-contracts'

/** Q1 仓位在说什么：仓位状态、费率与分位、谁在加、筹码堆在哪——只给判断用得上的杠杆面读数。 */
const REASONING_METRICS: readonly string[] = Object.freeze([
  'open-interest-notional-usd', 'open-interest-change-24h-pct', 'price-return-24h',
  'funding-rate-percent', 'funding-rate-percentile',
  'open-interest-change-4h-pct', 'open-interest-change-4h-percentile', 'open-interest-change-24h-percentile',
  'long-short-ratio-top-position', 'long-short-ratio-top-position-percentile', 'long-short-ratio-all-account',
  'footprint-densest-low-usd', 'footprint-densest-high-usd',
  'footprint-densest-share-percent', 'footprint-densest-distance-pct'
])

/** Q2 最近的风险在哪：结算前预估 / 下次结算 / 基差、强平带估算、最密带、持仓与价格——用来找先出事的位置与改口条件。 */
const INVALIDATION_METRICS: readonly string[] = Object.freeze([
  'funding-estimated-rate-percent', 'funding-next-settlement-at', 'funding-basis-rate-percent',
  'funding-rate-percent', 'funding-rate-percentile',
  'liquidation-band-below-low-usd', 'liquidation-band-below-high-usd',
  'liquidation-band-below-notional-usd', 'liquidation-band-below-distance-pct',
  'liquidation-band-above-low-usd', 'liquidation-band-above-high-usd',
  'liquidation-band-above-notional-usd', 'liquidation-band-above-distance-pct',
  'liquidation-map-total-notional-usd',
  'open-interest-change-4h-pct', 'open-interest-change-24h-pct', 'open-interest-change-4h-percentile',
  'price-return-24h',
  'footprint-densest-low-usd', 'footprint-densest-high-usd',
  'footprint-densest-share-percent', 'footprint-densest-distance-pct',
  'long-short-ratio-top-position-percentile', 'long-short-ratio-all-account'
])

const POSITIONING_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  reasoning: REASONING_METRICS,
  invalidation: INVALIDATION_METRICS,
  // Q3 复用前两问已给的读数，不再带新数据。
  report: [],
  // 观点卡复用前几问与 report，不再带新数据。
  postCard: []
})

const POSITIONING_QUESTIONS: readonly SessionOpenQuestion[] = Object.freeze([
  {
    id: 'reasoning',
    zh: '第 1 问（内部，不展示）：仓位在说什么？BTC、ETH 各在哪一档（新多 / 空头回补 / 新空 / 多头被清；判不出就写缺哪条）；这次快照里真正有信息量的是哪条事实（例：持仓增、价格涨、费率到 93 分位＝杠杆撑起来的涨），其余读数只当背景，不铺全表、不做统计搬运。说「谁在加」只用大户持仓比（另两条只在方向与大户持仓比相反时并列）；费率必须带符号、按给到的原样精度写（0.000178% 不许写成 0%），相对它自己最近的几个结算点只说定性的偏紧 / 偏松 / 接近拥挤；每个数照抄给到的位数，不凑整、不补 0、不把三条多空比平均成一个数。这一问不进给客户的正文。',
    en: 'Question 1 (internal, never shown): what is the positioning saying? Name the state for BTC and ETH (new longs / short covering / new shorts / longs flushed; when it cannot be judged, name the missing leg), and the one fact in this snapshot that actually carries information (for example: open interest up, price up and funding at the 93rd percentile means leverage is carrying the rally); everything else is background — do not dump the table. When naming who is adding, use the top-trader position ratio only (the other two ratios appear only when they point the other way). Funding keeps its sign and the precision it is given (0.000178% must never become 0%), and tightness is qualitative against its own recent settlements. Copy every number at the precision it is given, no rounding, no padding zeros, never average the three ratios. This question never reaches the client.'
  },
  {
    id: 'invalidation',
    zh: '第 2 问（内部，不展示）：最近的风险在哪？如果第 1 问成立，先出事的位置 / 时点 / 距离是什么——最密带、强平带（带在哪、距现价多远、带厚多少，估算）、下一次资金费率结算（几点 UTC、预估费率是否要翻）；什么情况说明判断错了（哪个读数、越过哪条线、往哪边）。只用这次给到的读数；没给到的写缺哪条、具名原因，不编数字和时刻。这一问不进给客户的正文。',
    en: 'Question 2 (internal, never shown): where is the nearest risk? If question 1 holds, where and when would it break first — the densest band, the liquidation band (where it sits, how far from price, how thick; an estimate), the next funding settlement (what UTC time, whether the estimated rate is about to flip); and what would prove the call wrong (which reading, crosses which line, in which direction). Use only the readings given here; anything missing is a named gap — never invent a number or a time. This question never reaches the client.'
  },
  {
    id: 'report',
    zh: '第 3 问（唯一展示：页面与推送正文）：写给客户的一段自然语言即时备注。第一句给判断和该做什么（哪边拥挤、风险在哪边；有单怎么做、空仓等什么）；只引 2–3 个真正支撑结论的读数并带解读；风平浪静时一句话就够（如「这个命中只到记录级别，现在还不用动手」），不凑段、不凑条、不设小标题；口径说明 / 免责不进出口，提到强平带时标一次「估算 · 非交易所强平数据」；缺数据只在影响判断时一句带过（缺哪条、这次判不了）；不写行情方向词（看多 / 看空 / 震荡 / 偏多 / 偏空）、不写目标价、胜率；引用数字照原精度；BTC、ETH 同档可合写、不同档分写；长度以客户一屏读完为准（约 200–300 字），不写死条数。只复用前两问已给的读数，不再带新读数。',
    en: 'Question 3 (the only shown text: page and push body): one natural-language flash note for the client. The first sentence gives the call and what to do (which side is crowded, where the risk sits; what holders should do, what flat readers wait for); cite only the 2–3 readings that truly support the call, with interpretation; when nothing is happening, one sentence is enough (for example: this hit is record-level only, no action needed yet) — never pad paragraphs or items, never add headings; scope and disclaimers stay out of the prose, except marking liquidation bands once as "estimate, not exchange liquidation data" when mentioned; missing data gets one sentence only when it changes the judgement (which leg is missing, cannot be judged this time); no market-direction words (bullish, bearish, range, leaning long, leaning short), no price targets, no win rate; keep the original precision; BTC and ETH may share a sentence when in the same state, otherwise write them separately; about 200–300 Chinese characters so the client reads it on one screen, with no fixed item count. Reuse only the readings already given in questions 1 and 2; bring no new readings.'
  },
  {
    id: 'postCard',
    zh: '可选观点卡问（不进页面与推送正文）：是否把这次分析另写成一张送进观点池的短卡？回答观点卡正文，或只答「不送」。回答一张观点卡正文＝你决定送；回答「不送」或留空＝不送。只查形状（一个非空 text），不设字数或措辞门禁；宁缺毋滥，下面六条同时满足才送：① 有明确判断（方向/风险/动作）并说清期限 / 催化 / 关键位；② 2–4 个带截至时刻与出处的可核读数，照原精度；③ 写明失效条件 / 什么算看错；④ 影响面至少到 BTC/ETH 或美股/宏观级，或正在发生具体大风险/大机会；⑤ 与上次比有变化 / 新催化 / 反常识；⑥ 读者今天可能因此动钱 / 防亏 / 改判断。例行「震荡/轻仓等确认」、没有方向或没有失效条件、只复述读数 / 刚公布数据 / 日报式更新、单币种小币 / 小众事件、与上次同判断且无变化，任一命中就不送。另写一张卡，不复述整篇 report；写什么与不写什么见技能。',
    en: 'Optional view-card question (never shown in the page or push body): should this analysis also become a short card for the view pool? Reply with the view-card text, or just "不送" (do not send). A view-card reply means you decided to send it; "不送" or an empty reply means do not send. Only shape is checked (one non-empty text); there is no length or wording gate. Send only when all six hold at once: (1) a clear call (direction/risk/action) with its horizon / catalyst / key level; (2) 2–4 verifiable readings with as-of time and source, at their original precision; (3) the invalidation condition / what would prove it wrong; (4) scope at least BTC/ETH or US equities/macro level, or a concrete large risk/opportunity already unfolding; (5) a change since last time / new catalyst / counter-intuitive point; (6) the reader might act on it today to move money / avoid a loss / change a view. Do not send when any of these applies: routine "range / light position, wait for confirmation"; no direction or no invalidation; merely restating readings / a just-released data point / a daily-style update; a single small-cap coin / niche event; the same call as last time with no change. Write a separate card; do not repeat the whole report. See the skill for what to write and what to leave out.'
  }
])

/**
 * 戌狗的单段标题：`report` 是唯一展示段，页面与推送直接展示这一段连续的话，不印小标题。
 */
export const positioningNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ report: '正文' }),
  'en-US': Object.freeze({ report: 'Report' })
})

export const positioningProfile: SessionProfile = Object.freeze({
  id: 'positioning',
  // `subjects`：只许引用 BTC / ETH——同一族 metric 还有代币化纳指（QQQUSDT）。
  questions: specsOf(POSITIONING_QUESTIONS, POSITIONING_METRICS, ['reasoning', 'invalidation', 'report'], [], {}, {
    reasoning: ['BTC', 'ETH'],
    invalidation: ['BTC', 'ETH']
  }),
  narrative: {
    labels: 'positioning' as const,
    // 单段正文：只展示 report 这一段；旧的 previous/judgement/expectation/plan 不再声明。
    sections: [
      { key: 'report' as const, from: ['report'] as const }
    ] as const
  },
  // 没有方向问、没有「建议 / 避免」两行动作问：两个 id 都不声明（平台可选契约）。
  summaryFrom: 'report'
})

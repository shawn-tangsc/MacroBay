/**
 * Owner: products/market-intelligence/service/intelligence/analysis。
 *
 * 恐惧贪婪（寅虎）一份配置。2026-12-09 拆出（一档一个文件）。
 */
import type { SessionOpenQuestion } from './analysisSessionDialoguePrototype'
import { specsOf } from '@capabilities/shared-contracts'
import type { SessionProfile, SessionQuestionFamily } from './analysisSessionProfiles'
const FEAR_GREED_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // ①水平与变化 + ②时间结构：档位、上一档、变化点数、档内连续天数、一年分位与基数。
  previous: [
    'fear-greed-index', 'fear-greed-band', 'fear-greed-previous-band', 'fear-greed-change-points',
    'fear-greed-band-streak-days', 'fear-greed-percentile', 'fear-greed-percentile-basis-days'
  ],
  // ③多路证据：**指数本身是第一路**，然后偏斜（防跌保费）三项、资金费率、ETF 净流（当日＋5 日）、
  // 稳定币（水平＋1 日变化）、舆情。指数与档位以前只放第一问，可这一问的问句第一路就是
  // 「指数」——问句要点名它，就必须在它自己的切片里看到（用户 2026-12-09 的口径）。
  // ETF 20 日累计不进：它讲的是趋势，不是这一路的「现在」。
  judgement: [
    'fear-greed-index', 'fear-greed-band',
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
    zh: '第一句先说现在是什么状态、比上一份变了什么（从哪一档到哪一档、跨了几档、多少点），再把这个位置意味着什么接在同一句里；这一句就是这一行的摘要，**不许用只念数字的句子开头**（「6 分、比上次低 2 分、没换档」单独成句不合格），也**不许写成没有主语的句子**（「继续走低」这类，读者不知道是谁在走低）。说现在的事就写「现在」，说前一次就写「刚才」或「上一次」。缺哪个数就说缺哪个，不要拿别的数顶。',
    en: 'Open with the state, then what changed since the previous reading — which band to which, how many bands crossed, how many points — and connect what the position means in the same sentence; that sentence is this row\'s summary, so **do not open with a sentence that only reads out numbers** ("6 points, 2 lower than last time, same band" on its own does not pass) and **do not write a sentence without a subject** ("still falling" leaves the reader unsure what is falling). Say now for what is happening and just now or last time for the previous reading. ” From the second sentence on, give the readings: which band sentiment is in and where it is heading (quote the band, do not re-derive it from the score), the points changed since the previous reading and whether the band changed, how many days it has stayed in this band, and whether this is a one-year extreme — quoting a percentile requires naming its basis in days; below 300 days, do not mention a percentile. If a reading is missing, say which one; do not substitute another.'
  },
  {
    id: 'judgement',
    zh: '六路证据一致吗？逐路说，**先写这条读数的原始值与符号，再给方向**——例如「稳定币 1 日 +7.9 亿美元，是净流入」「BTC ETF 5 日 −4.29 亿美元，是净流出」。规则是**正号＝流入／走高，负号＝流出／走低**：不许把负号说成流入，也不许把两个窗口的数混成一个。**ETF 必须按资产分开报**：BTC、ETH 各自报当日与 5 日两条数，不许用「ETF」一个词概括两条腿，也不许把一条腿的数说成另一条腿的。然后点名哪几路同向、哪几路分歧——**这份名单只许引用你刚在前面报过方向的那几路**：前面说偏弱的不许出现在「偏强」里。指数与偏斜是两件事，不许相加；也不许用「互相印证」当结论代替点名。如果某一路没拿到，就写「这一路没拿到」，不要给它安方向。',
    en: 'Do the six legs agree? For each leg, **state the raw value and its sign first, then the direction** — e.g. “stablecoins +790m on the day, an inflow”, “BTC ETF −429m over five days, an outflow”. The rule is **a plus sign means inflow / higher, a minus sign means outflow / lower**: never call a minus an inflow, and never merge the two windows into one number. **Report ETFs per asset**: BTC and ETH each with their own daily and five-day figures; never use “ETF” to cover both legs, and never attribute one leg’s number to the other. Then name which legs agree and which diverge — **that list may cite only the legs whose direction you have just given**: a leg you called weak must not appear among the strong ones. The index and the skew are two things; never add them, and never answer with “they confirm each other” instead of naming the legs. If a leg was not read, say so and give it no direction.'
  },
  {
    id: 'divergence',
    zh: '价格有没有印证？用 24 小时与 3 天的价格收益，说清是哪一种：怕但没人卖、跌了才怕、贪但钱在撤，还是同向。同向只算确认，反向才是信息；不要顺手解释为什么会背离。',
    en: 'Does price confirm it? Using the 24-hour and 3-day returns, say which one it is: fear with no selling, fear that only followed a fall, greed while money leaves, or the same direction. Agreement only confirms; divergence is the information — do not go on to explain why it diverged.'
  },
  {
    id: 'expectation',
    zh: '现在处在什么阶段？第一句必须直接给判断本身——出清、中继、拥挤、钝化，四选一，然后**直接讲下去**：为什么这么判、看的是哪几路读数，写成自然接续（「仍按出清判断——指数 6 分、连续 25 天…」）。**不许出现「依据：」「结论：」「判断：」「论据：」这类名词标签**，也不许只列条件不给判断（列了一串「看到什么才算转折」却说不出现在是什么阶段就是不合格）。第二句起再说转折条件：看到哪条读数怎么变才算转折，条件要指向具体读数（哪一条、往哪个方向、越过什么算变），不预测点位、不写「历史上通常」。',
    en: 'Which stage is this? The first sentence must give the call itself — capitulation, continuation, crowding, or blunting, pick one — and then **carry straight on**: why the call, on which legs, as ordinary prose (“still capitulation — the index sits at 6, 25 days running…”). **No noun labels such as “Basis:”, “Conclusion:”, “Judgement:” or “Argument:”**, and never list conditions without the call. From the second sentence on, give the turn conditions: name the reading, its direction and the boundary, with no price targets and no “historically it usually”.'
  },
  {
    id: 'chip',
    zh: '只回答一行：方向：偏多/偏空/震荡。方向指这份情绪对风险偏好的含义，不是指数本身的涨跌。指数在极度恐惧或极度贪婪档时不许给「震荡」；给不出方向就写「暂不判断」并说缺哪一路；证据打架写「信号冲突」并说哪两路。偏斜缺、或多路证据缺两路以上时，方向给「暂不判断」并说缺哪一路。不要写别的。',
    en: 'One line only: direction (偏多 / 偏空 / 震荡) and confidence (高 / 中 / 低). The direction is what this sentiment means for risk appetite, not where the index is going. In the extreme-fear or extreme-greed band, do not answer 震荡; if no direction can be judged, write 暂不判断 and name the missing leg; if the evidence conflicts, write 信号冲突 and name the two legs. With the skew missing, or two or more legs missing, the confidence may not be 高. Nothing else.'
  },
  {
    id: 'plan',
    zh: '该怎么做？这一段是全文最后一段的**操作建议**：先用一句话说这份情绪对持仓的含义（不是指数会怎么走），然后另起两行固定写「建议：…」「避免：…」；这两行只写动作（不追、减半、分批、等确认再进、先不动），不写数字、百分比、价位或仓位。依据不足就两侧都写「依据不足，先不动」。',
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

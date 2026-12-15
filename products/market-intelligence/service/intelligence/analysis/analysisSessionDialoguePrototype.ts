/**
 * 「一问一答、说人话」的原型件（用户 2026-12-06 17:1x）。
 *
 * **不接生产链路**：这里只有三件可判定的东西，用来证明这条路能落：
 * 1. 四问的任务消息（每轮只问一件事，只带该轮需要的东西，不塞大 JSON）；
 * 2. 回答末尾那一行极短芯片（`方向：偏空`；旧记录带 `｜置信度：中` 也能解析，值丢弃）的解析；
 * 3. 散文里的数字核出处：每个百分比必须能在本次快照里找到，找不到就点名是哪句哪个数。
 *
 * 之所以先做成原型：现在发布体是结构化 JSON，改成散文要动契约（`AnalysisSummary` 加
 * `sessionNarrative` 或另开文档型记录），那是单独一笔，不在原型里偷改。
 */

import { ANALYSIS_DIRECTION_TERMS, type AnalysisDirectionTerm } from '../../../contracts/analystSharedWriting'

export type SessionOpenQuestionId =
  | 'previous' | 'judgement' | 'expectation' | 'plan' | 'chip'
  // 辰龙（日历发布解读，用户 2026-12-06 22:2x）：按 v2 技能的问法走七问。
  | 'event' | 'variables' | 'transmission' | 'pricing' | 'scenarios'
  // 子鼠（市场状态，2026-12-06 规格）：这一拍在动什么 / 动的性质 / 跨资产是否同步 / 接下来盯什么。
  | 'move' | 'nature' | 'sync' | 'watch'
  // 未羊（资金面，2026-12-06 规格）：钱在进还是出（两条腿）/ 是持续还是一次性 / 与价格是否背离。
  | 'flow' | 'persistence' | 'divergence'
  // 未羊的平静日短版（用户 2026-12-07 真机后重做）：结论 / 论证 / 预期判断 / 观察点 /
  // 操作建议 / 芯片（用户当天再补：四段齐全，动作那一段不能少）。
  | 'conclusion' | 'reasoning' | 'action'
  // 收束写报道那一步（用户 2026-12-14）：前面每一问只产出该环节的结论，最后这一问把它们
  // 收成一篇简短报道，读者看到的是它，而不是七问答案拼起来。
  | 'report'
  // 资金面卡上那句「一句话故事」（用户 2026-12-13）：只说钱贵不贵、松不松，无数字。
  | 'story'

export type SessionOpenQuestion = Readonly<{ id: SessionOpenQuestionId; zh: string; en: string }>

/**
 * 四问：**问的顺序**按推理链（过去 → 原因 → 预期 → 怎么做），**读者看到的顺序**是
 * 过去 8 小时 → 后面 8 小时预期 → 原因 → 操作建议（用户 2026-12-06 18:4x 给的四段）。
 * 预期排在原因之后问，是因为模型要先有原因才写得动预期；上屏时再按用户要的顺序重排。
 */
export const sessionOpenQuestions: readonly SessionOpenQuestion[] = Object.freeze([
  { id: 'previous', zh: '过去 8 小时这一盘是怎么走的？先说涨还是跌、幅度多少（只用这次给到的 8 小时读数），再说和另一个主流币比谁强谁弱。给具体数值，不许给时段起名字（不要写「亚洲盘」「欧洲盘」这类名字）。', en: 'How did the last 8 hours go? Give the move and the size, using only the 8-hour readings provided in this run, and say which of the two majors was stronger. Name the window, never the session.' },
  { id: 'judgement', zh: '是什么在主导？一两句说清原因：哪几股力量在推，依据的是哪几条读数。', en: 'What is driving it? One or two sentences: which forces, and on which readings.' },
  { id: 'expectation', zh: '后面 8 小时可能会怎样？只给方向与大致节奏，不写点位，**不要复述原因**（原因单独一段讲）。', en: 'What is likely over the next 8 hours? Direction and rough pace only, no price targets, and do not restate the reasons.' },
  // 局面那一句只讲打法：让模型复述「过去 8 小时怎样」会把它写进动作段，与 skill 的「动作段只写动作」冲突。
  { id: 'plan', zh: '该怎么做？先用一句话说这盘现在该怎么打（只讲打法，不重述涨跌、不复述读数），然后另起两行，固定写「建议：…」与「避免：…」各一句。**这两行只写动作**（等回踩确认、分批、减半、不追第一根放量、等确认再进），**不要写任何数字、百分比或价位**（例如不要写「跌 2% 再进」）。', en: 'What should the reader do? One sentence on how to play this session now — the plan only, no restating the move or the readings — then two fixed lines: 建议 and 避免. Those two lines name actions only (wait for the retest, scale in, halve, do not chase the first spike) — never a number, percentage or price level.' },
  // 用户 17:2x：**只有这一问是结构化的**，不混进别的回答。
  { id: 'chip', zh: '只回答一行：方向：偏多/偏空/震荡/暂不判断/信号冲突。不要写别的。', en: 'One line only: 方向：偏多/偏空/震荡/暂不判断/信号冲突. Nothing else.' }
])

/** 一套问题：哪一档用哪一套（盘口＝五问，发布解读＝七问）。 */
export type SessionOpenQuestionSet = Readonly<{ id: 'session-open' | 'calendar-event' | 'ust-rates' | 'market-state' | 'market-state-weekly' | 'capital' | 'capital-quiet' | 'fear-greed' | 'positioning'; questions: readonly SessionOpenQuestion[] }>

/**
 * 辰龙的七问（用户 2026-12-06 22:2x，按 v2 技能的问法）：
 * 这场发布 / 关键变量 / 传导 / 定价 / 情景 / 怎么做 / 芯片。
 */
export const calendarEventQuestions: readonly SessionOpenQuestion[] = Object.freeze([
  { id: 'event', zh: '这场发布是什么？谁发布的、什么时候、指标是什么，实际值多少，对比预期与前值偏离多少；预期来源要说清（机构共识 / 市场定价 / 未取到）。', en: 'What was released? Who, when, the indicator, the actual value, and how far it missed or beat the consensus and previous; name the source of the consensus.' },
  { id: 'variables', zh: '3–7 个关键变量，每个写「当前读数（哪个读口、哪个窗口）＋ 关键阈值」；读口里没有阈值读数就写「这次没有对应阈值读数」，不许自己编一个整数。', en: 'Three to seven key variables, each with its current reading (tool and window) and its threshold; if no threshold reading exists, say so instead of inventing a number.' },
  { id: 'transmission', zh: '传导链：主链一条、次链最多两条，每条写「第一环 → … → 最后影响什么」，标时滞（即时 / 1–3 天 / 1–4 周 / 1–3 月）以及是放大还是衰减。', en: 'The transmission: one main chain and up to two secondary, each from the first link to the last, tagged with its lag and whether it amplifies or fades.' },
  { id: 'pricing', zh: '定价：政策区间与市场定价差多少、实际利率读数与方向、发布后 15 分钟跨资产反应（必须写「反应未走完」）。', en: 'Pricing: the gap between the policy range and market pricing, the real-rate level and direction, and the 15-minute cross-asset reaction (say the reaction is not finished).' },
  { id: 'scenarios', zh: '情景：乐观 / 中性 / 悲观三档，各写触发条件与概率粗档（低 / 中 / 高，不写百分数）。', en: 'Scenarios: bull, base and bear, each with its trigger and a coarse probability tier — never a percentage.' },
  { id: 'plan', zh: '该怎么做？先用一句话说这场的含义，然后另起两行「建议：…」「避免：…」；这两行只写动作，不写数字、百分比或价位。', en: 'What should the reader do? One sentence on what this release means, then two lines: 建议 and 避免 — actions only, no numbers or price levels.' },
  { id: 'chip', zh: '只回答一行：方向：偏多/偏空/震荡。不要写别的。', en: 'One line only: direction and confidence. Nothing else.' }
])

export const calendarEventQuestionSet: SessionOpenQuestionSet = Object.freeze({ id: 'calendar-event', questions: calendarEventQuestions })
export const sessionOpenQuestionSet: SessionOpenQuestionSet = Object.freeze({ id: 'session-open', questions: sessionOpenQuestions })

/**
 * 未羊的五问（资金面规格，2026-12-06；资金情绪 出规格、框架接线）。
 *
 * 两条腿（稳定币＝链上存量、ETF＝基金申赎）**必须分开说**：一正一负时读者要能看出是哪条腿在动。
 * 两件事在这份文本里写死，因为它们是这一档最容易写错的地方：
 * - **稳定币快照没有百分比读数**（`projectCapital` 只投美元金额），所以不许自己换算成百分比；
 * - **ETF 是 T+1，稳定币是完整 UTC 日**，两条腿不同天时各自写「截至哪天」。
 */
export const capitalQuestions: readonly SessionOpenQuestion[] = Object.freeze([
  {
    id: 'flow',
    zh: '钱在进还是在出？稳定币与 ETF **两条腿分开说**：稳定币总供给多少美元、最近一个完整 UTC 日变了多少美元；BTC 与 ETH 现货 ETF 最近一个交易日各自净流入还是净流出、多少美元。某条腿这次没读到就写「这条腿这次没拿到」，**不许用另一条腿的数替代**。ETF 是 T+1，写明是哪个交易日；两条腿不是同一天时，各自写「截至哪天」。这次只给美元金额、没有百分比读数，**不许自己换算成百分比**。',
    en: 'Is money coming in or going out? Answer for the two legs separately: the stablecoin total supply in USD and how much it moved over the last complete UTC day; and whether BTC and ETH spot ETFs took in or paid out on their latest trading day, in USD. If one leg was not read this time, say so for that leg and never stand in with the other leg. ETFs are T+1: name the trading day, and when the two legs are not the same date, give each its own as-of date. This run carries USD amounts only, no percentages: never convert one yourself.'
  },
  {
    id: 'persistence',
    zh: '这是持续还是一次性的？用更长窗口判断，每个窗口只引这次给到的读数、并带它自己的数据日：稳定币 7 日与 30 日变化、ETF 3 日、5 日与 20 日累计。**单日不算趋势**——1 日变化只做脚注，长窗口跟上一问的当日读数同向才叫「持续」；只有当日动、长窗口没跟上就写「一次性」；两个窗口方向相反就写「来回摆」。某个窗口没读到就写「这个窗口这次没拿到」，**不许拿更短的窗口顶替**（1 日不许顶 7 日，3 日不许顶 5 日，5 日不许顶 20 日）。',
    en: 'Persistent or one-off? Judge on the longer windows, citing only the readings given here and each one’s own data date: the stablecoin 7-day and 30-day changes, and the ETF 3-, 5- and 20-day cumulatives. One day is never a trend: the single-day move is a footnote, and only a long window pointing the same way as the latest day counts as persistent. When only the latest day moved, say one-off; opposite directions mean it is swinging back and forth. If a window was not read, say so for that window; never let a shorter window stand in for a longer one (one day cannot stand in for seven, three days for five, five days for twenty).'
  },
  {
    id: 'divergence',
    zh: '资金流和价格是否背离？用这次给到的价格读数（24 小时、3 天、BTC 相对 ETH 的 2 小时）说它们同向还是背离；如果给到的漂移规则已经判出背离（例如「现货流出而价格未跌」），直接引用那句判断，**不要自己再算一遍**。**同向一句带过，背离要单独说清是哪条读数与价格反向**——它比同向更值得读者注意。只说这一次读数呈现的事实，不预测价格往哪走；没有价格读数或没有背离判定就写「这次没有背离判定」，**不许拿别的数自己推**。',
    en: 'Do flows diverge from price? Use the price readings attached here (24 hours, 3 days, BTC versus ETH over 2 hours) to say whether they agree or diverge; if the divergence rule already fired (for example "spot flowing out while price has not fallen"), quote that verdict instead of recomputing it. **When they agree, one sentence is enough; a divergence must be stated on its own, naming which reading runs against price** — that is what the reader needs to see. Describe only what these readings show, never where price is going; with no price reading or no divergence verdict, say it is missing and do not infer one from other numbers.'
  },
  {
    id: 'watch',
    zh: '接下来盯什么？只写下一轮要看的**哪几条读数的方向**（稳定币总供给、ETF 净流、5 日累计），以及看到什么变化就该改判断。这次没有新读数，**不要写任何数字、阈值或日期**——阈值不在这次快照里。',
    en: 'What should be watched next? Name only which readings to follow next (stablecoin total supply, ETF net flow, the 5-day cumulative) and what change would force a different call. This run carries no new readings: write no numbers, thresholds or dates, because thresholds are not part of this snapshot.'
  },
  {
    id: 'plan',
    zh: '该怎么做？先用一句话说这盘资金面的局面（钱在进还是在出、持续还是一次性），然后另起两行固定写「建议：…」「避免：…」各一句。这两行**只写动作**（分批、等下一轮读数确认、不追第一天的大额流出），**不要写任何数字、百分比或价位**。',
    en: 'What should the reader do? One sentence on the funding picture, then two fixed lines: 建议 and 避免. Those two lines name actions only (scale in, wait for the next reading to confirm, do not chase the first day of a large outflow) and must contain no numbers, percentages or price levels.'
  },
  {
    id: 'story',
    zh: '最后用**一句话**说清现在钱贵不贵、松不松（例如「信用利差在走阔、逆回购在减少，美元融资在收紧」）。只说这些：**不要带任何数字、百分比、日期或价位**；这一次的读数里没有信用利差、逆回购、美元兑日元时，就只按这次给到的读数说钱的进出，不要编那几项。',
    en: 'Close with **one sentence** on whether money is expensive or easy right now (for example: "credit spreads are widening, reverse repo is falling, dollar funding is tightening"). Say only that: no numbers, percentages, dates or price levels. When this run carries no credit-spread, reverse-repo or USD/JPY reading, speak only from the readings given and do not invent those.'
  },
  {
    id: 'chip',
    zh: '只回答一行：方向：偏多/偏空/震荡。这里的方向指**资金面对风险资产的支撑**（两条腿同向净流入＝偏多，同向净流出＝偏空，一正一负或读数不够＝震荡），不是价格预测。不要写别的。',
    en: 'One line only: 方向：偏多/偏空/震荡 — the direction means how the funding picture supports risk assets (both legs netting in means 偏多, both out means 偏空, mixed or unreadable means 震荡), never a price forecast. Nothing else.'
  }
])

export const capitalQuestionSet: SessionOpenQuestionSet = Object.freeze({ id: 'capital', questions: capitalQuestions })

/**
 * 资金面的**平静日短版**（用户 2026-12-07 真机后重做）：**结论 / 论证 / 预期判断 / 观察点 / 芯片**。
 *
 * 上一版只有「一句结论 + 一个观察点」，读者评价「一句没头没尾的话」——平静是「今天没动」，
 * 不是「无事发生」：今天 1 日 −0.28% 在噪声里，但 7 日 −0.93%、30 日 −4.45%、连续四天流出，
 * 这些因果必须写出来。所以短版按四段写，只是每段更短：
 *
 * 1. **结论**：一句，**主语必须点名**（是资金面没动，还是价格没动）——「今天没动」这种没有主语的
 *    句子不许出现；ETF 那条腿触发时，主语要点 ETF。
 * 2. **论证**：2–3 句，回答「凭什么」：1/7/30 日的美元金额（带数据日）、连续几天同向、
 *    ETF 那条腿跟没跟（读不到写缺口）、资金面与价格同向还是背离（有价格读数才能说）。
 * 3. **预期判断**：一句判断 + 一句失效条件；**不许拿观察点冒充判断**。
 * 4. **观察点**：下一轮看哪条读数的方向（以「下一轮看：」开头）。
 * 5. **芯片**：只回方向（用户 2026-12-07：「｜置信度：中 我不关注」）。
 *
 * 问题文本里**不许出现百分比写法**：两个比例由路由代码判定（`decideCapitalQuietDay`），
 * 正文只许引用快照里真有的数；模型自己算出的百分比没有出处，会被现有校验拒收。
 */
export const capitalQuietQuestions: readonly SessionOpenQuestion[] = Object.freeze([
  {
    id: 'conclusion',
    zh: '用一句话说清今天**资金面**怎么样。**主语必须点名**：是稳定币总量几乎没动，还是 ETF 净流在动（ETF 的 T+1 净流触发时，主语就点 ETF，并写明是哪个交易日）。不要写「今天没动」这种没有主语的句子；可以带一个美元金额，但**不要写百分比**（这次快照没有百分比读数，不许自己换算）。',
    en: 'In one sentence: how the funding picture looks today. Name the subject — the stablecoin total supply barely moved, or the ETF net flow is the one moving (when the T+1 ETF flow triggered, name the ETF and its trading day). Never a subjectless "it did not move today". One USD amount is fine; no percentages — this snapshot carries none.'
  },
  {
    id: 'reasoning',
    zh: '凭什么这么说？2–3 句说清依据：1 日、7 日、30 日的美元金额各是多少（每个数带数据日）、长窗口跟没跟上（**单日不算趋势**：只有长窗口与当日同向才写「持续」，没跟上就写「一次性」）、ETF 那条腿跟没跟（3 日、5 日、20 日，读不到就写缺口）、资金面和价格是同向还是背离（只有给了价格读数才能说）。**只引用这里给的读数，不要换算成百分比。**',
    en: 'Why? Two or three sentences of evidence: the one-day, seven-day and thirty-day USD amounts, each with its data date; whether the longer windows followed (**one day is never a trend**: say persistent only when a long window points the same way, one-off when it does not); whether the ETF leg followed (3-, 5- and 20-day, say it is missing if unread); and whether flows and price agree or diverge (only if a price reading was given). Use only the readings here; do not convert to percentages.'
  },
  {
    id: 'judgement',
    zh: '给一句**预期判断**，后面跟一句失效条件（例如「只要 7 日还在流出，上行的弹药就在变少；7 日转正这条判断作废」）。这是判断，不是观察点——**不要写「继续看…」这种**。不要写数字、百分比或价位。',
    en: 'One forward-looking call, followed by the condition that voids it (for example: while the seven-day keeps flowing out, the upside has less fuel; it turns positive and this call is void). This is a judgement, not a watch point — do not write "keep watching". No numbers, percentages or price levels.'
  },
  {
    id: 'watch',
    zh: '再给一个下一轮观察点，**以「下一轮看：」开头**，只写看哪条读数的方向。不要写数字、阈值或日期。',
    en: 'One thing to watch next, starting with "Next, watch:" and naming only which reading to follow. No numbers, thresholds or dates.'
  },
  {
    id: 'action',
    zh: '给**一条操作建议**：只写动作（等下一轮读数确认、分批、先不动、把仓位保持不变），**不要写任何数字、百分比或点位**。',
    en: 'One line of advice: the action only (wait for the next reading to confirm, scale in, stand pat, keep the position as is). No numbers, percentages or price levels.'
  },
  {
    id: 'story',
    zh: '最后用**一句话**说清现在钱贵不贵、松不松（例如「信用利差在走阔、逆回购在减少，美元融资在收紧」）。只说这些：**不要带任何数字、百分比、日期或价位**；这一次的读数里没有信用利差、逆回购、美元兑日元时，就只按这次给到的读数说钱的进出，不要编那几项。',
    en: 'Close with **one sentence** on whether money is expensive or easy right now. Say only that: no numbers, percentages, dates or price levels. When this run carries no credit-spread, reverse-repo or USD/JPY reading, speak only from the readings given and do not invent those.'
  },
  {
    id: 'chip',
    zh: '只回答一行：方向：偏多/偏空/震荡。平静日方向只许给「震荡」。不要写别的。',
    en: 'One line only: 方向：偏多/偏空/震荡. On a quiet day the direction is 震荡. Nothing else.'
  }
])

export const capitalQuietQuestionSet: SessionOpenQuestionSet = Object.freeze({ id: 'capital', questions: capitalQuietQuestions })

/** 每问的返回形状：前四问是人话，第五问是唯一的结构化一行。 */
export type SessionOpenAnswerShape = 'prose' | 'prose-plus-two-lines' | 'chip-line'

export function answerShapeOf(id: SessionOpenQuestionId): SessionOpenAnswerShape {
  if (id === 'chip') return 'chip-line'
  if (id === 'plan') return 'prose-plus-two-lines'
  return 'prose'
}

/**
 * 某一问失败时的语义（用户 2026-12-06 建议，按此原型实现）。
 *
 * - Q1/Q2 是这条结论的骨架：拿不到就**整条失败**，不发布半截；
 * - Q3/Q4/Q5 是该段的补充：失败就**该段写缺口**，其余照常发布。
 */
export type SessionAnswerFailurePolicy = 'fail-run' | 'gap-section'

export function failurePolicyOf(id: SessionOpenQuestionId): SessionAnswerFailurePolicy {
  // 两套问题的**前两问**都是骨架：盘口是「上一段 / 原因」，发布解读是「这场发布 / 关键变量」。
  return id === 'previous' || id === 'judgement' || id === 'event' || id === 'variables' ? 'fail-run' : 'gap-section'
}

/**
 * 四段的标题与**上屏顺序**（用户 2026-12-06 18:4x）：过去 8 小时 → 后面 8 小时预期 → 原因 → 操作建议。
 * 顺序写在这里一处：推送、时间轴行、详情读的都是同一份正文，不再各排一次。
 */
export const sessionNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '过去 8 小时', expectation: '后面 8 小时预期', judgement: '原因', plan: '操作建议' }),
  'en-US': Object.freeze({ previous: 'Last 8 hours', expectation: 'Next 8 hours', judgement: 'Why', plan: 'What to do' })
})

/**
 * 资金面那档的四个标题（2026-12-06）：**不沿用盘口那套**。
 *
 * 「过去 8 小时」对资金面没有意义——它是日粒度的存量与净流；套上盘口标题，读者会以为在讲
 * 价格走势。四个标题各自对应一问（或两问）的语义，顺序与 `capitalProfile.narrative` 一致。
 */
export const capitalNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '钱在往哪走', judgement: '是持续还是一次性', expectation: '背离与接下来', plan: '怎么做' }),
  'en-US': Object.freeze({ previous: 'Where the money is going', judgement: 'Persistent or one-off', expectation: 'Divergence and what to watch', plan: 'What to do' })
})

/**
 * 资金面**平静日短版**的两个标题（用户 2026-12-08）：短版只有两段，用「是持续还是一次性」
 * 这种标题会留一个空段，读者会以为那段丢了。
 */
export const capitalQuietNarrativeSectionLabels = Object.freeze({
  // 四段（用户 2026-12-07 定，手动/自动一样）：结论 / 依据 / 判断 / 操作建议。
  'zh-CN': Object.freeze({ previous: '结论', judgement: '论据', expectation: '判断', plan: '操作建议' }),
  'en-US': Object.freeze({ previous: 'The call', judgement: 'Evidence', expectation: 'What is likely', plan: 'What to do' })
})

/**
 * 日历发布那档的四个标题（用户 2026-12-07）：**不沿用盘口那套**——辰龙没有「过去 8 小时」。
 * 四个标题与界面 `calendarEventNarrative` 同字，顺序是发布 → 关键变量 → 传导与定价 → 情景与动作。
 */
export const calendarEventNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '这场发布', judgement: '关键变量', expectation: '传导与定价', plan: '情景与动作' }),
  'en-US': Object.freeze({ previous: 'This release', judgement: 'Key variables', expectation: 'Transmission and pricing', plan: 'Scenarios and what to do' })
})

/**
 * 曲线/利率路径触发那档（2026-12-10 真机）：这次没有「发布」，第一段标题是「这次变动」。
 */
export const ustRatesNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '这次变动', judgement: '关键变量', expectation: '传导与定价', plan: '情景与动作' }),
  'en-US': Object.freeze({ previous: 'This move', judgement: 'Key variables', expectation: 'Transmission and pricing', plan: 'Scenarios and what to do' })
})

/**
 * 子鼠那档的四个标题（用户 2026-12-07 11:5x，共振视角）：**不沿用盘口那套**——
 * 子鼠讲的是「谁跟谁一起动」，写「过去 8 小时」既不是它的视野、也不是它的时间尺度。
 *
 * 与 `productText.marketStateNarrative` 同字（详情卡与时间轴行必须是同一套标题）。
 */
export const marketStateNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '谁在一起动', judgement: '共振的结构与来路', expectation: '后面盯什么', plan: '怎么做' }),
  'en-US': Object.freeze({ previous: 'Who is moving together', judgement: 'The shape and the source', expectation: 'What to watch next', plan: 'What to do' })
})

/**
 * 戌狗的四个标题（用户 2026-12-07）：持仓与价格 / 费率与拥挤 / 环境与接下来盯什么 / 操作建议。
 *
 * 不沿用盘口那套：「过去 8 小时」「原因」对持仓与费率是错的说法——持仓看的是 24 小时变化，
 * 费率看的是一个结算点到下一个；而且持仓段一开头就要答「谁在推」（价与持仓的四象限）。
 */
export const positioningNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '持仓与价格', judgement: '费率与拥挤', expectation: '环境与接下来盯什么', plan: '操作建议' }),
  'en-US': Object.freeze({ previous: 'Open interest and price', judgement: 'Funding and crowding', expectation: 'Backdrop and what to watch', plan: 'What to do' })
})

/** 哪几档有自己的四段标题：其余沿用盘口那套（历史记录也照旧）。 */
export type NamedNarrativeKind = 'capital' | 'calendar-event' | 'ust-rates' | 'market-state' | 'positioning'

export type SessionNarrativeParts = Readonly<{
  previous: string
  judgement: string
  expectation: string
  suggested: string
  avoid: string
  language?: 'zh-CN' | 'en-US'
  /** 有自己一套标题的档（今天只有资金面）；不给就沿用盘口那套。 */
  kind?: NamedNarrativeKind
  /** 平静日短版：按四段写，动作段是一句话（不套「建议：/避免：」两行）。 */
  quiet?: boolean
  /** 短版动作段的正文（一句话）；缺省时退回 `suggested`/`avoid` 那两行。 */
  planText?: string
}>

/**
 * 拼成读者读的那条正文：**四个小标题 + 各自的正文**，「建议」「避免」在操作建议里各占一行。
 *
 * 只用四条已经拿到的答案与两段动作，不重写、不改写、不截断。
 */
export function composeSessionNarrative(input: SessionNarrativeParts): string {
  const language = input.language ?? 'zh-CN'
  const labels = input.quiet === true
    ? capitalQuietNarrativeSectionLabels[language]
    : input.kind === 'capital'
      ? capitalNarrativeSectionLabels[language]
    : input.kind === 'calendar-event'
      ? calendarEventNarrativeSectionLabels[language]
      : input.kind === 'market-state'
        ? marketStateNarrativeSectionLabels[language]
        : input.kind === 'positioning'
          ? positioningNarrativeSectionLabels[language]
          : sessionNarrativeSectionLabels[language]
  /**
   * 四段顺序**全档统一**：过去这一段 → 为什么（原因/性质）→ 后面怎么走 → 怎么做。
   *
   * 2026-12-09 用户口径（Chief 批准）：盘口按 skill 就是「过去 8 小时 → 原因 → 后面 8 小时 → 动作」，
   * 实现却把「后面 8 小时预期」排在「原因」前面，读者会比预期早一段看到预期。别的档（资金面
   * 流向→持续性→背离、持仓→费率、水平→证据→印证、发布→变量→传导）同样是「先讲已发生的与为什么，
   * 再讲接下来」——所以不再按档分叉，只留这一个顺序。
   */
  const order = ['previous', 'judgement', 'expectation', 'plan'] as const satisfies readonly ('previous' | 'judgement' | 'expectation' | 'plan')[]
  const planCopy = language === 'zh-CN' ? { suggested: '建议：', avoid: '避免：' } : { suggested: 'Do: ', avoid: 'Avoid: ' }
  const body = (text: string) => text.trim() === '' ? (language === 'zh-CN' ? '这次没拿到。' : 'Not available this time.') : text.trim()
  const sectionOf = (key: 'previous' | 'judgement' | 'expectation' | 'plan'): string => key === 'plan'
    // 短版的动作是一句话（`planText`）：再套「建议：/避免：」就成了空壳两行。
    ? (input.quiet === true
      ? `${labels.plan}\n${body(input.planText ?? '')}`
      : `${labels.plan}\n${planCopy.suggested}${body(input.suggested)}\n${planCopy.avoid}${body(input.avoid)}`)
    : `${labels[key]}\n${body(input[key])}`
  return order.map(sectionOf).join('\n\n')
}

/**
 * 一条**已存摘要**的四段行正文：给时间轴行用。
 *
 * 四段缺席（旧行、别的档）就返回 `undefined`，由调用方落回它自己的旧字段——不在这里猜一份出来。
 * 「建议」「避免」优先取 `sessionPlan` 那两段（推送与详情是同一份），没有才退回 plan 段。
 * 标题按记录自己的 `kind` 取：资金面那条行必须用资金面的四个标题，不能套盘口的。
 */
export function sessionNarrativeBodyOf(summary: Readonly<{
  proseLanguage?: 'zh-CN' | 'en-US'
  sessionNarrative?: Readonly<{ previous: string; judgement: string; expectation: string; plan: string; kind?: string; quiet?: boolean }>
  sessionPlan?: Readonly<{ avoid: string; suggested: string }>
}> | undefined): string | undefined {
  const narrative = summary?.sessionNarrative
  if (narrative === undefined) return undefined
  return composeSessionNarrative({
    previous: narrative.previous,
    judgement: narrative.judgement,
    expectation: narrative.expectation,
    suggested: summary?.sessionPlan?.suggested ?? narrative.plan,
    avoid: summary?.sessionPlan?.avoid ?? '',
    ...(narrative.quiet === true ? { planText: narrative.plan } : {}),
    ...(summary?.proseLanguage === undefined ? {} : { language: summary.proseLanguage }),
    // 具名档全转发（含子鼠）：漏一档，那条时间轴行就会回落成盘口标题（读者会读到「过去 8 小时」）。
    ...(narrative.kind === 'capital' || narrative.kind === 'calendar-event' || narrative.kind === 'market-state' || narrative.kind === 'positioning'
      ? { kind: narrative.kind }
      : {}),
    // 短版标记一起转：漏了它，所有四段标题都会印出来，两段是空的。
    ...(narrative.quiet === true ? { quiet: true } : {})
  })
}

/**
 * Q4 的两行固定形状：`建议：…` / `避免：…`。
 *
 * **这是解析，不是判定**（用户 2026-12-09：不许拿写法卡正文的输出）。所以：
 * - 认得的写法放宽到 markdown 加粗、「建议如下」「建议——」「建议 …」这几种常见形态；
 * - 真拆不出来也**不判模型写错**：原文照旧进正文（`narrative.plan`），两行动作由调用方
 *   写一句「没能拆出这一行」的具名缺口，而不是说「没有可用的回答」。
 */
export function parsePlanLines(text: string): Readonly<{ suggested?: string; avoid?: string }> {
  const lineOf = (label: string): string | undefined => {
    const pattern = new RegExp(`^[\\s>*#]*${label}[^\\n：:]{0,4}?[：:、—–-]?\\s*(.+)$`, 'mu')
    return pattern.exec(text)?.[1]?.trim()
  }
  const suggested = lineOf('建议')
  const avoid = lineOf('避免')
  return { ...(suggested === undefined || suggested === '' ? {} : { suggested }), ...(avoid === undefined || avoid === '' ? {} : { avoid }) }
}

/** 每轮消息：只问一件，附该问自己的输出约定。 */
export function buildSessionOpenQuestionMessage(input: Readonly<{
  question: SessionOpenQuestion
  language: 'zh-CN' | 'en-US'
  /** 这一轮之前已经问到的答案（保持上下文，节省重发快照）。 */
  previousAnswers?: readonly Readonly<{ id: SessionOpenQuestionId; text: string }>[]
  /** 前面几问已确认的读数行（读者可读）：有它就只灌事实、不回灌原句。**只放新增的那些**。 */
  priorFacts?: readonly string[]
  /** 前面几问一共确认过多少条读数（只用来写「无新增」那一句，不重印内容）。 */
  priorConfirmedCount?: number
}>): readonly Readonly<{ role: 'user'; content: string }>[] {
  const ask = input.language === 'zh-CN' ? input.question.zh : input.question.en
  /**
   * 前面几问回灌什么：**只灌事实，不灌原句**（Chief 2026-12-08）。
   *
   * 原句回灌会让模型照着学措辞——第一问写了「这一拍」，后面每一问都跟着写。所以这里优先用
   * `priorFacts`（前面几问已经确认的读数行），没有它才退回原句（老调用方）。
   */
  /**
   * 前面几问的读数**只发新增**（用户 2026-12-13：会话里每问重印一遍是纯重复，白烧 token）。
   *
   * 模型上一轮已经在会话历史里看过那些行；再贴一遍，读者看到的是题面墙，模型也不多拿到任何信息。
   * 一条新增都没有时只写一句「已确认 N 条，无新增」——既说清上下文还在，又不重印清单。
   */
  const newFacts = input.priorFacts ?? []
  const prior = newFacts.length > 0
    ? newFacts.map(fact => `- ${fact}`).join('\n')
    : (input.priorFacts !== undefined && (input.priorConfirmedCount ?? 0) > 0
      ? `（已确认 ${input.priorConfirmedCount} 条读数，这一问没有新增）`
      : (input.previousAnswers ?? []).map(answer => `- ${answer.id}: ${answer.text}`).join('\n'))
  const priorHeading = input.priorFacts !== undefined && (newFacts.length > 0 || (input.priorConfirmedCount ?? 0) > 0)
    ? '## 前面几问已经确认的读数'
    : '## 前面几问的答案'
  const shape = answerShapeOf(input.question.id)
  const contract = shape === 'chip-line'
    ? '**只回一行**：`方向：偏多/偏空/震荡`，不要别的字。'
    : shape === 'prose-plus-two-lines'
      ? '**先用一句话说怎么打**，然后另起两行固定写「建议：…」与「避免：…」各一句；这两行只写动作，不许出现数字、百分比或价位；不要 JSON。'
      /**
       * 散文那一支**不再写任何写法要求**（用户 2026-12-13 真机：这些句子被原样贴进读者会话）。
       *
       * 「2–4 句」「不要以『依据』开头」「引用只用时间窗口」这类是写给模型的行为约束，
       * 已经写进 `agents/skills/market-state/SKILL.md`——那里读者看不到，而且模型每次都会读到。
       * 题面只留「这一问答什么」。
       */
      : ''
  const lines = [
    ...(prior === '' ? [] : [priorHeading, prior, '']),
    `## ${ask}`,
    ...(contract === '' ? [] : ['', contract])
  ]
  return [{ role: 'user', content: lines.join('\n') }]
}

export type SessionOpenChip = Readonly<{
  /** 方向词取共用渲染契约的闭集（`ANALYSIS_DIRECTION_TERMS`）：五个词，不是一个三元组。 */
  direction?: AnalysisDirectionTerm
  confidence?: '高' | '中' | '低'
  /** 这一次有没有下判断（模型标，不由方向推断）。 */
  judged?: 'judged' | 'undecided'
}>

/** 从一段人话里抽末尾那行芯片；没有就返回空对象（不猜方向）。 */
export function parseSessionOpenChip(text: string): SessionOpenChip {
  /**
   * 「判定：有判断/判不出」是**模型自己标的**（2026-12-15）：方向与「这次有没有下判断」是两件事，
   * 22:55 那次方向给的是偏空、正文却写着判不出。所以这一格单独解析，不由方向推断。
   */
  const judgedMatch = /判定[：:]\s*(有判断|判不出)/u.exec(text)
  const judged = judgedMatch === null ? undefined : judgedMatch[1] === '判不出' ? 'undecided' as const : 'judged' as const
  // 词表与题面同源：模型照题面写的五档都要认，否则「暂不判断」与「信号冲突」一起落空。
  const match = new RegExp(`方向[：:]\\s*(${ANALYSIS_DIRECTION_TERMS.join('|')})(?:\\s*[｜|]\\s*置信度[：:]\\s*(高|中|低))?`, 'u').exec(text)
  if (match === null) return judged === undefined ? {} : { judged }
  return {
    direction: match[1] as SessionOpenChip['direction'],
    ...(match[2] === undefined ? {} : { confidence: match[2] as SessionOpenChip['confidence'] }),
    ...(judged === undefined ? {} : { judged })
  }
}

/**
 * 散文里的百分比必须能在本次快照里找到出处；找不到就点名「哪一句、哪个数」。
 *
 * **这是事实核对，不是写法判定**（用户 2026-12-09：不许拿规则卡 AI 的正文）。
 * 判据只有一条：这个数在本次冻结快照里有没有出处。它写几位小数、用哪种说法，都不是罪——
 * 所以要拿「正文写的那个数」和「快照值按同样位数舍入后的数」比：相等就说明它是某个真实读数
 * 的写法，放行；快照里根本没有这个量级的数才入缺口。
 *
 * 只核**百分比**（`12.4%` 这种）：整数金额、点位、条数不是判据，误杀比漏判更贵。
 */
export function untracedProseNumber(input: Readonly<{
  text: string
  /** 本次快照里所有数值（facts 的 value，字符串里的百分数已抽出）。 */
  snapshotNumbers: readonly number[]
}>): Readonly<{ sentence: string; number: string }> | undefined {
  const sentences = input.text.split(/(?<=[。！？!?])|\n/u).map(part => part.trim()).filter(part => part !== '')
  const candidates = input.snapshotNumbers.map(value => Math.abs(value))
  for (const sentence of sentences) {
    for (const match of sentence.matchAll(/(-?\d+(?:\.\d+)?)%/gu)) {
      const written = match[1]!
      const value = Math.abs(Number(written))
      // 小数位取自**正文自己写的那个数**：写几位就按几位比，多写一位就不算同一次读数。
      const decimals = (written.split('.')[1] ?? '').length
      if (candidates.some(candidate => Number(candidate.toFixed(decimals)) === value)) continue
      return { sentence, number: match[0] }
    }
  }
  return undefined
}

/** 缺口原因的人话：兜底句要说得清「为什么没给」，不许只写「依据不足」。 */
export function sessionGapReasonText(reason: string): string {
  const copy: Readonly<Record<string, string>> = {
    'number-not-traced': '里面的数字在本次读数里找不到出处',
    'empty-answer': '模型没有给出回答',
    timeout: '没等到回答，超时了',
    'text-invoker-missing': '调用通路没接上',
    'model-not-ready': '模型还没就绪',
    threw: '调用中断了'
  }
  return copy[reason] ?? '这次没有完成'
}

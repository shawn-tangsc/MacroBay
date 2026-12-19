import type { SessionOpenQuestion, SessionOpenQuestionSet } from '@capabilities/shared-contracts'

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

/**
 * 盘口（酉鸡）五问的题面与问题集（② 层从产品的 `analysisSessionDialoguePrototype.ts` 搬入）。
 * 问题的返回形状与字段类型在 `@capabilities/shared-contracts`。
 */
import type { SessionOpenQuestion, SessionOpenQuestionSet } from '@capabilities/shared-contracts'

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
  { id: 'chip', zh: '只回答一行：方向：偏多/偏空/震荡/暂不判断/信号冲突。不要写别的。', en: 'One line only: 方向：偏多/偏空/震荡/暂不判断/信号冲突. Nothing else.' },
  // 可选观点卡问（平台 postCard 约定）：排在五问之后、非 fatal、不带读数；回答卡正文=送，答「不送」或留空=不送。
  {
    id: 'postCard',
    zh: '可选观点卡问（不进四段正文与推送）：是否把这次盘口另写成一张送进观点池的短卡？回答观点卡正文，或只答「不送」。回答观点卡正文＝你决定送；回答「不送」或留空＝不送。只查形状（一个非空 text），不设字数或措辞门禁；宁缺毋滥，六条高门槛同时满足才送：① 有明确判断（方向/风险/动作）并说清管到什么时候（期限 / 催化 / 关键位）；② 2–4 个带截至时刻与出处的可核读数，照原精度；③ 写明失效条件 / 什么算看错；④ 影响面至少到 BTC/ETH 或美股/宏观级，或正在发生具体大风险/大机会；⑤ 与上次比有变化 / 新催化 / 反常识；⑥ 读者今天可能因此动钱 / 防亏 / 改判断。不送：例行「震荡/轻仓等确认」、没有方向或没有失效条件、只复述读数 / 刚公布数据 / 日报式更新、单币种小币 / 小众事件、与上次同判断且无变化，任一命中就不送。决定送时直接写观点卡正文（约 300 字，五件：一句判断 + 管到什么时候 / 什么位置（本盘约 8 小时有效窗口）；2–4 个关键读数带截至时刻与出处；失效条件 / 关键位（带确认方式）；接下来盯什么验证；来源：哪条分析 / 时刻，署名「酉鸡 · 跨资产策略师」），不要写成 JSON 或加字段名，不要复述整篇盘口。不冒充分析师本人持仓 / 身份、不把预测写成事实、不露内部 runId / 记录 id / 快照哈希 / 模型名。只查形状，不设字数 / 措辞门禁；收不收由巳蛇初读判（不豁免、不直通、不自动发）。',
    en: 'Optional view-card question (never shown in the four reader sections or push): should this session analysis also become a short card for the view pool? Reply with the view-card text, or just "不送" (do not send). A view-card reply means you decided to send it; "不送" or an empty reply means do not send. Only shape is checked (one non-empty text); there is no length or wording gate. Prefer nothing over a weak card; send only when all six high-bar conditions hold at once: (1) a clear call (direction / risk / action) with its horizon / catalyst / key level; (2) 2–4 verifiable readings with as-of time and source, at their original precision; (3) the invalidation condition / what would prove it wrong; (4) scope at least BTC/ETH or US equities/macro level, or a concrete large risk/opportunity already unfolding; (5) a change since last time / new catalyst / counter-intuitive point; (6) the reader might act on it today to move money / avoid a loss / change a view. Do not send when any of these applies: routine "range / light position, wait for confirmation"; no direction or no invalidation; merely restating readings / a just-released data point / a daily-style update; a single small-cap coin / niche event; the same call as last time with no change. If sending, write the card body directly (about 300 Chinese characters; five parts: one call + how long / where it holds (about an 8-hour effective window for this session); 2–4 key readings with as-of time and source; invalidation / key level (with its confirmation); what to watch next; source: which analysis / time, signed "酉鸡 · 跨资产策略师"), do not write JSON or add field names, and do not repeat the whole session report. Do not impersonate the analyst or claim personal positions, do not present a forecast as fact, and do not expose internal runId, record id, snapshot hash, or model name. Only shape is checked; there is no word-count or wording gate; whether to accept is decided by the shisha initial review (no exemption, no direct pass, no auto-publish).'
  }
])

export const sessionOpenQuestionSet: SessionOpenQuestionSet = Object.freeze({ id: 'session-open', questions: sessionOpenQuestions })

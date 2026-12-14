import type { SessionOpenQuestion } from './analysisSessionDialoguePrototype'

/**
 * 子鼠**周档**（每周一次的环境判断）六问题面。技术方案 184 §1.4、需求稿 183 §六。
 *
 * 与盘中那份（`analysisSessionMarketStateQuestions.ts`）是两套题面，不改盘中那六个问题：
 * 盘中问的是「刚刚谁在动、这一拍像什么」，周档问的是「这三天是什么环境、什么条件让它作废」。
 *
 * 三条口径写死在这里，改之前先看理由：
 *
 * 1. **窗口写「过去三天」，不许写「过去七天」**（Chief 2026-12-13 定）。分析事实层的窗口表只有
 *    15m / 2h / 8h / 24h / 3d（`crossAssetAnalysisWindows.ts`），`7d` 只是取数范围、没有 7d 收益
 *    这条事实。题面写「七天」而事实层没有它，模型只会写「读不到」——叫周档是因为每周跑一次，
 *    不代表回看七天。
 * 2. **环境名是闭集**：风险规避 / 折现率主导 / 风险偏好 / 风险偏好修复 / 加密独走（用户 2026-12-12
 *    定的五个档；读者面只用中文档名，不出现英文代号）。
 * 3. **仓位只出文字、不出数字**（用户 2026-12-13 定）：三句话各自闭集、都标「建议」。这是一条
 *    **题面约束**，不是代码校验——代码不去读它写了什么（AGENTS 2026-12-09：内容不许当判据）。
 */
export const MARKET_STATE_WEEKLY_QUESTIONS: readonly SessionOpenQuestion[] = Object.freeze([
  {
    id: 'conclusion',
    zh: '先用一句话说清：过去三天这个市场是哪种环境，由哪一层主导。环境名只许从这五个里选一个：风险规避、折现率主导、风险偏好、风险偏好修复、加密独走。判不出就写「判不出」，并说清缺的是哪条腿、样本不够、还是读数过期——不许拿现有的几条腿凑一个出来。这一句说的是过去三天；不写点位、目标价，也不出现「规则」「阈值」「上沿」「判读」这类内部词。**读数齐全时不要交代「齐全」，只写判断本身。**',
    en: 'Say in one sentence which environment the market has been in over the past three days, and which layer is driving it. The environment may only be one of these five: 风险规避, 折现率主导, 风险偏好, 风险偏好修复, 加密独走. If it cannot be judged, write 判不出 and say which leg is missing, whether the sample is too short, or whether the readings are stale — never assemble one out of the legs you happen to have. This is about the past three days. No price levels, no targets, and none of the internal words 规则/阈值/上沿/判读. **When every reading is there, do not mention it — write the judgement itself.**'
  },
  {
    id: 'reasoning',
    zh: '给**恰好三条**依据，一条一句。每条写清四件事：哪条腿（BTC / ETH / 纳指 / 美元 / 黄金）、哪个窗口（15 分钟 / 2 小时 / 8 小时 / 24 小时 / 3 天）、朝哪个方向、幅度多少，并写出这个读数是什么时点的。只用这次给到的读数；某条腿这次没有读数就直说它缺，不拿别的腿替。**读数齐全时一个字都不许提「齐全」「五条腿都在」——那是默认状态；只有真有缺口才写。****BTC 与 ETH 算同一件事，不许当成两条独立依据。**',
    en: 'Give **exactly three** pieces of evidence, one per sentence. Each names four things: which leg (BTC / ETH / the Nasdaq 100 / the dollar / gold), which window (15m / 2h / 8h / 24h / 3 days), which way, and how large — plus the instant that reading is from. Use only the readings given in this run; if a leg has no reading this time, say it is missing instead of standing in for it. **When nothing is missing, say nothing about it — no "all readings are in", no "all five legs are here": that is the default state.** **BTC and ETH count as one, not as two independent pieces of evidence.**'
  },
  {
    id: 'expectation',
    zh: '这条判断在什么情况下作废？写清三件事：哪条腿、越过什么（例如「美元 1 小时收益由负转正」）、在哪个窗口站住就算这条判断作废。只用上面引用过的读数，不编数字、不写点位。判不出就直说「判不出，这一周不下结论」，并说清缺什么。',
    en: 'What would make this judgement void? Name three things: which leg, crossing what (for example "the dollar\'s one-hour return turns positive"), and in which window it has to hold for the call to be void. Use only the readings cited above; invent no figure and no price level. If it cannot be judged, say 判不出，这一周不下结论 and say what is missing.'
  },
  {
    id: 'event',
    zh: '这一周里最值得盯的一两场日程是什么？只说这次给到的日程：事件名、时刻、重要性各说清楚，再说它可能让哪条腿动。没有日程、或者这次没给到日程，就说读不到——不要编事件，也不要把行情当事件。',
    en: 'Which one or two scheduled events are worth watching this week? Use only the calendar given in this run: name, time and importance, and say which leg each could move. If nothing is scheduled, or no calendar was given this time, say it could not be read — do not invent events and do not treat a price move as an event.'
  },
  {
    id: 'action',
    zh: '给读者两句话，两句都标「建议」，并写明这不是交易指令。第一句说日内怎么做，只许从这三句里选一句：继续做 / 降频 / 停手。第二句说仓位程度，只许从这三句里选一句：能满做 / 半做 / 不做。**正文里直接说出方向本身（偏空／偏多／震荡），读者看到的是这句话，界面上那一行他看不到，所以只写方向、不写它的名字**。**两边都要交代**：顺着这一档方向的人写该做什么（例：这一档偏空 →「按偏空这一侧做」）；反着的人（例：这一档偏空、他手上是多头）写「降频」或「停手」、仓位写「半做」或「不做」，**不叫你反手**。这两句只说那个方向做多密，不是叫你去做多。**不许出现任何仓位数字、比例、金额或价位**（例如不许写「三成」「减半仓」「加两倍」）。判不出的时候，两句就是「停手」和「不做」。',
    en: 'Give the reader two lines, both marked 建议, and state plainly that this is not a trading instruction. The first line says what to do intraday and must be one of exactly three: 继续做 / 降频 / 停手. The second is how much of that to run and must be one of exactly three: 能满做 / 半做 / 不做. **State the direction itself (偏空 / 偏多 / 震荡); the reader sees this sentence, not the interface row, so write the direction and not the row\'s name.** **Speak to both sides**: those aligned with this tier get what to do (this tier bearish → "run the bearish side"); those against it (this tier bearish while they are long) get 降频 or 停手 and 半做 or 不做 — **never tell them to flip**. These two lines say how hard to run that side, never that you should go long. **No position number, ratio, amount or price level may appear.** When it cannot be judged, the two lines are 停手 and 不做.',
  },
  {
    // chip 仍排在动作之后：动作那一段写完要能读到方向（与盘中那份同序）。
    id: 'chip',
    zh: '只回答一行：方向：偏多/偏空/震荡｜判定：有判断/判不出。这一行说的是这一周风险资产（以 BTC 为主）的方向倾向，不是复述上面那个环境名。判不出方向写「暂不判断」，不要写成「震荡」；「判定」写这一次到底有没有下结论，不由方向推断。**如果第一问（环境）你已经写了「判不出」，这一行必须是「暂不判断」**——同一个市场不能一边说判不出环境、一边给出方向；这时方向缺的是哪条腿，在上文说清。',
    en: 'One line only: 方向：偏多/偏空/震荡｜判定：有判断/判不出. It states this week\'s directional bias for risk assets (BTC above all), not a restatement of the environment name. If the direction cannot be judged, write 暂不判断, not 震荡; 判定 says whether this run reached a call at all, and is never inferred from the direction. **If you wrote 判不出 in the environment answer, this line must be 暂不判断** — one market cannot be "cannot tell the environment" and also have a direction; name the missing leg where you explain it.'
  }
])

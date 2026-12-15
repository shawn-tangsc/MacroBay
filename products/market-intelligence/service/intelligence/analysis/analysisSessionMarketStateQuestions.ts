import type { SessionOpenQuestion } from './analysisSessionDialoguePrototype'

/**
 * 子鼠（市场状态）六问的题面。
 *
 * 从 `analysisSessionProfiles` 抽出来（2026-12-08）：那份文件已越过 500 行硬线（506），
 * 而这一块是完整、自足的配置。**只搬不改**，导入路径由原文件原样 re-export。
 */
export const MARKET_STATE_QUESTIONS: readonly SessionOpenQuestion[] = Object.freeze([
  {
    id: 'move',
    zh: '现在谁在动、朝哪个方向？先看现在各条腿的方向。第二句**一次性点名这次缺的是哪几条读数**（用「15 分钟价格收益」这类读者说法），**只在开头说这一次，后面各段不许再提**。**读数齐全的时候，一个字都不许提「齐全」「五条腿都在」——那是默认状态，报它等于废话；只有真有缺口才写。**然后说现在哪些资产在一起动：BTC、ETH、纳指、美元、黄金，谁跟谁同向、谁在背离。说现在的事就写「现在」，说前一次就写「刚才」或「上一次」。这次给到的是**参考**：够用就按它说；不够用、或者拿不准，**你自己用只读工具去取**（例如跨资产快照、宏观快照、市场背离那几个），**需要才调，不需要不要调**。取回来的数要写清来源与时刻（哪个工具、哪条序列、截至几时），不许写「我查了一下」这种没有出处的话。某条腿没有读数就说它缺，不拿别的腿替它，也不许把「这次没给到我」说成「市场上没有读数」。',
    en: 'Who is moving right now, and which way? Start with this beat\'s direction on every leg. The second sentence names **once** which readings are missing this time (reader wording such as "15-minute return"), and that is the only place the gap list appears — never repeat it in later sections. **When nothing is missing, say nothing about it: no "all readings are in", no "all five legs are here" — that is the default state and reporting it is noise.** Then say which assets are moving together — for BTC, ETH, the Nasdaq 100, the dollar and gold: who is moving the same way, who is diverging. Say now for what is happening and just now or last time for the previous reading. What you are given here is a **reference**: use it when it is enough; when it is not, or you are unsure, **fetch it yourself with your read-only tools** (the cross-asset snapshot, the macro snapshot, the divergence query and the like) — call them when you need them, not otherwise. Any figure you fetched must carry its source and instant (which tool, which series, as of when); never write "I checked" without a source. If a leg still has no reading, say it is missing instead of standing in for it, and never turn "not given to me this time" into "the market has no reading".'
  },
  {
    id: 'nature',
    zh: '这种一起动有多强、是什么结构？是全线同向（强共振）、还是只有 BTC 与 ETH 两条腿同向（币内共振）、还是各走各的（分化）。看的是这几条读数的对比：哪几条同号、哪几条反号、幅度差多少；再看这波是刚开始的异动，还是已经延续了一段时间——更长的窗口是不是也这样走。**至少三条腿有读数才可以用「共振」这个词**；不足三条就明说「现在只有加密在交易，另外几条腿未开市或还没更新」，并且不许据此给方向——那是时段造成的，不是市场信号。',
    en: 'How strong is this co-movement, and what shape does it have — all legs the same way, only BTC and ETH together, or each on its own? Base it on which readings share a sign, which do not, and how far apart the sizes are; then judge whether this is a fresh move or a continuation — check whether the longer windows are moving the same way. **Use the word resonance only when at least three legs have readings**; with fewer than three, say plainly that only crypto is trading and the other legs are closed or not updated, and do not draw a direction from that — it is a time-of-day effect, not a market signal.'
  },
  {
    id: 'sync',
    zh: '这种同向是怎么来的？走避险那条（美元走强、黄金也走强、风险资产走弱），还是走折现率那条（美元走强、黄金走弱），还是普涨（美元走弱）。有事件在推就点名是哪一场；没有就写缺口，不要猜。',
    en: 'Where does this co-movement come from: the safe-haven route (dollar and gold both up, risk assets down), the discount-rate route (dollar up, gold down), or a broad rally (dollar down)? Name the event if one is driving it; if none is known, say it is missing.'
  },
  {
    id: 'watch',
    zh: '这条判断**什么情况下作废**？给两三条可判定的条件，每条写清三件事：哪条腿、越过什么（例如「美元 1 小时收益由正转负」）、在哪个窗口站住就算这条判断不成立。顺带一句「不成立之后看什么」。只用上面引用过的读数；不预测价位、不编百分比。',
    en: 'What would make this judgement void? Give two or three checkable conditions, each naming three things: which leg, crossing what (for example "the dollar\'s one-hour return turns positive"), and in which window it has to hold for the call to fail. Add one line on what to look at once it fails. Use only the readings already cited; no price targets and no invented percentages.'
  },
  {
    // chip 仍排在 plan 之前：动作那一段写完要能读到这一行的**方向**（置信度已从读者可见处去掉）。
    id: 'chip',
    zh: '只回答一行：方向：偏多/偏空/震荡｜判定：有判断/判不出。判不出方向写「暂不判断」，不要写成「震荡」；「判定」写这一次到底有没有下结论（有判断 / 判不出），这一格不由方向推断。',
    en: 'One line only: 方向：偏多/偏空/震荡｜判定：有判断/判不出. If the direction cannot be judged, write 暂不判断, not 震荡; 判定 says whether this run reached a call at all (有判断 / 判不出) — it is never inferred from the direction.'
  },
  {
    // 结论/操作建议：**问在最后**（前面几问已经有事实、结构、来路、作废条件与方向），
    // 但组装给读者时排在最前（`narrative.sections.previous` 取它）。
    id: 'conclusion',
    zh: '现在给读者那句话：**第一句就是现在的操作建议**——从「继续做 / 降频 / 停手」里选一句，紧跟一句读者能照着做的动作（例：这一档方向偏空 →「降频：按偏空这一侧，维持现在的节奏，不追新单」）。**正文里直接说出方向本身（偏空／偏多／震荡）**：读者看到的是这句话，界面上那一行他看不到，所以只写方向，不写它的名字。**两边都要交代**：顺着这一档方向的人写该做什么；反着的人（例：这一档偏空、他手上是多头）写「降频」或「停手」，**不叫你反手**。这一句**不出现档位名，也不出现任何数字或百分比**；判不出时这一句写「停手」。',
    en: 'Now write the line the reader opens with: **the first sentence is the operational call for right now** — pick one of 继续做 / 降频 / 停手 and follow it with an action the reader can carry out (example: this tier is bearish → "降频：on the bearish side, keep the current pace, chase no new orders"). **State the direction itself (偏空 / 偏多 / 震荡)**: the reader sees this sentence, not the interface row, so write the direction and not the row\'s name. **Speak to both sides**: those aligned with this tier get what to do; those against it (this tier bearish while they are long) get 降频 or 停手 — **never tell them to flip**. **No tier name, no figures and no percentages in that sentence**; when it cannot be judged, that sentence is 停手.',
  },
  {
    id: 'plan',
    zh: '该怎么做？**这里只写具体做什么、要避开什么**（不要再把开头那句总动作重复一遍），另起两行固定写「建议：…」「避免：…」。这两行只写动作（等确认再进、分批、减半、不追第一根放量、先不动、观望），不写数字、百分比、价位或仓位。**建议写给顺着这一档方向的人**（例：这一档偏空 →「按偏空这一侧，分批轻做」）；**避免行留给反着的人一句**（例：这一档偏空而你手上是多头 →「降频或停手，不反手」），再写要看住的那件事。**正文里直接说方向本身（偏空／偏多／震荡）。****判不出的时候**：建议写这一档下能照做的动作（不新开仓，原有仓位先不动），避免写要看住的那一件（别照这份分析加仓）；两行不许写成同一句，也不许只写「依据不足」四个字。',
    en: 'What should the reader do? **Here write only the specific actions and what to avoid** (do not restate the overall call), then two lines: 建议 and 避免 — actions only, no numbers, percentages, price levels or position sizes. **建议 speaks to the side this tier points at** (this tier bearish → "on the bearish side, scale in lightly"); **避免 carries one line for the side it runs against** (this tier bearish while you are long → "cut frequency or stand aside, do not flip") plus the one risk to watch. **Name the direction itself (偏空 / 偏多 / 震荡).** **When nothing can be judged**: 建议 names what can actually be done in this tier (open nothing new, leave existing positions as they are) and 避免 names the one thing to watch (do not add to positions on this analysis); the two lines must not be the same sentence, and neither may be just 依据不足.',
  },
  {
    /**
     * 收束写报道（用户 2026-12-14）：七问是**思考链**，读者看到的只有这一篇。
     *
     * 它读的是前面每一步已经产出的结论（那些答案都已留痕在本次运行记录里），**不是重新自由发挥**；
     * 缺口前面已经说过一次，这里不再列；第一句仍是操作建议。
     */
    id: 'report',
    zh: '把前面每一步的结论收成**一篇简短、高效的报道**，这就是读者最终看到的那段文字（不是把上面的回答拼起来）。顺序固定为四段、段与段之间空一行、不加小标题：**① 第一句就是现在的操作建议**（继续做 / 降频 / 停手 + 一句能照做的动作，不出现档位名、不出现数字与百分比）；② 依据（哪一档、哪一层主导、谁同向谁背离，带腿、窗口与时点）；③ 作废条件（哪条腿越过什么、在哪个窗口站住就不成立）；④ 动作（该做什么、要避开什么）。缺口前面已经说过一次，这里**不要再列**；**中途自己补到过数的，就写实际补到的值并带上来源与时刻，不要再把它说成缺**。只用前面各步已经得出的结论，不许重新发挥、不许出现内部字段名。',
    en: 'Turn the conclusions of every step above into **one short, efficient report** — that is the text the reader finally sees (not the earlier answers stitched together). Fixed order, four paragraphs, one blank line between them, no headings: **① the first sentence is the operational call** (继续做 / 降频 / 停手 plus an action the reader can carry out; no tier name, no figures, no percentages); ② the evidence (which tier, which layer drives it, who is moving together or diverging — with leg, window and instant); ③ what would void it (which leg crossing what, holding in which window); ④ the action (what to do and what to avoid). The gap list was already stated once — **do not repeat it**; **anything you fetched yourself goes in with its own source and instant, and is never described as missing**. Use only the conclusions reached above, invent nothing, and keep internal field names out.'
  },
])
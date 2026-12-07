/**
 * 四段小标题按档取（用户 2026-12-07 11:3x：子鼠的卡片上出现了「过去 8 小时」）。
 *
 * 六档各自一套，键与运行记录里的 `sessionNarrative.kind` 是**同一个闭集**：
 *
 * | 档 | 第一段 | 第二段（判断） | 第三段（预期） | 第四段（动作） |
 * |---|---|---|---|---|
 * | 酉鸡 定时盘口 | 过去 8 小时 | 原因 | 后面 8 小时预期 | 操作建议 |
 * | 子鼠 市场状态 | 这一拍谁在动 | 动的性质 | 跨资产与观察点 | 操作建议 |
 * | 寅虎 恐惧贪婪 | 怕到什么程度 | 为什么值得说 | 背离与接下来 | 操作建议 |
 * | 戌狗 永续持仓 | 持仓与费率 | 性质与背离 | 接下来盯什么 | 操作建议 |
 * | 未羊 资金面 | 钱在往哪走 | 是持续还是一次性 | 背离与接下来 | 怎么做 |
 * | 辰龙 宏观发布 | 这场发布 | 关键变量 | 传导与定价 | 情景与动作 |
 *
 * **旧记录没有 `kind`**（那一列落地之前写下的行）沿用盘口那套——历史不改写；但**新记录每一档都写
 * kind**（`analysisSessionDialogueRecord`），所以「子鼠的正文前面挂『过去 8 小时』」不会再出现。
 *
 * 这里是**唯一**判据：文案在 `productText`，组件不再自己 `switch`——两处各写一份，加一档就会
 * 漏一处，而漏的那一处表现是「标题串档」，读者只会觉得结巴。
 */
export type SessionNarrativeTitles = Readonly<{
  previous: string
  judgement: string
  expectation: string
  plan: string
}>

export type SessionNarrativeTitlesText = Readonly<{
  sessionNarrative: Readonly<{ past: string; cause: string; expectation: string; plan: string }>
  marketStateNarrative: Readonly<{ move: string; nature: string; sync: string; plan: string }>
  fearGreedNarrative: Readonly<{ fear: string; why: string; divergence: string; plan: string }>
  positioningNarrative: Readonly<{ position: string; nature: string; watch: string; plan: string }>
  capitalNarrative: Readonly<{ flow: string; persistence: string; divergence: string; plan: string }>
  /** 资金面平静日短版：只有两段（结论、接下来盯什么）。 */
  capitalQuietNarrative: Readonly<{ conclusion: string; reasoning: string; expectation: string; plan: string }>
  calendarEventNarrative: Readonly<{ event: string; variables: string; transmission: string; scenarios: string }>
}>

/** 这一档的四段标题；`kind` 缺席（旧记录）走盘口那套。 */
export function sessionNarrativeTitlesOf(
  kind: string | undefined,
  text: SessionNarrativeTitlesText,
  /** 平静日短版（用户 2026-12-08）：只有两段，后两段没有标题——给了就会印出两个空段。 */
  quiet = false
): SessionNarrativeTitles {
  if (quiet) {
    return {
      previous: text.capitalQuietNarrative.conclusion,
      judgement: text.capitalQuietNarrative.reasoning,
      expectation: text.capitalQuietNarrative.expectation,
      plan: text.capitalQuietNarrative.plan
    }
  }
  switch (kind) {
    case 'calendar-event':
      return {
        previous: text.calendarEventNarrative.event,
        judgement: text.calendarEventNarrative.variables,
        expectation: text.calendarEventNarrative.transmission,
        plan: text.calendarEventNarrative.scenarios
      }
    case 'market-state':
      return {
        previous: text.marketStateNarrative.move,
        judgement: text.marketStateNarrative.nature,
        expectation: text.marketStateNarrative.sync,
        plan: text.marketStateNarrative.plan
      }
    case 'fear-greed':
      return {
        previous: text.fearGreedNarrative.fear,
        judgement: text.fearGreedNarrative.why,
        expectation: text.fearGreedNarrative.divergence,
        plan: text.fearGreedNarrative.plan
      }
    case 'positioning':
      return {
        previous: text.positioningNarrative.position,
        judgement: text.positioningNarrative.nature,
        expectation: text.positioningNarrative.watch,
        plan: text.positioningNarrative.plan
      }
    case 'capital':
      return {
        previous: text.capitalNarrative.flow,
        judgement: text.capitalNarrative.persistence,
        expectation: text.capitalNarrative.divergence,
        plan: text.capitalNarrative.plan
      }
    default:
      return {
        previous: text.sessionNarrative.past,
        judgement: text.sessionNarrative.cause,
        expectation: text.sessionNarrative.expectation,
        plan: text.sessionNarrative.plan
      }
  }
}

/**
 * 正文若是把**小标题**又说了一遍，就只留后半句。
 *
 * 2026-12-07 真机：详情读成「谁在一起动 / 谁在一起动只有加密这两条线有读数」——小标题与正文首句
 * 都来自模型那份文本，模型会把标题词再说一次。**这是界面该负责的事**：提示词不可控，
 * 而「不结巴」是排版问题（Chief：别去改模型提示词）。
 *
 * 三条边界：正文以标题开头才剥；剥完只剩标点就原样返回（不产出空段）；比较用 trim 后的标题。
 */
export function withoutRepeatedLeadingTitle(body: string, title: string): string {
  const trimmedBody = body.trim()
  const trimmedTitle = title.trim()
  if (trimmedTitle === '' || !trimmedBody.startsWith(trimmedTitle)) return trimmedBody
  const rest = trimmedBody.slice(trimmedTitle.length).replace(/^[\s，、,：:。;；|｜·—–-]+/u, '').trim()
  // 整段就是标题（或剥完只剩标点）：保留原文，别把这一段变成空句。
  return rest === '' ? trimmedBody : rest
}

import { appendSourceUrl } from './analysisConclusionText'

/**
 * 舆情解读的**最终标准文案**（用户 2026-12-07 定，卡片与手机推送同一份）。
 *
 * 固定五段，顺序不许变：
 * 1. 什么时候 —— 收到/发布时间，**由代码填**（模型不写，也不许改写）；
 * 2. 发生了什么 —— 谁、做了什么、哪家说的；
 * 3. 影响哪个市场 —— 哪个资产/板块 + 传导路径；
 * 4. 我的判断 —— 方向 + 强度 + 什么情况下这个判断会错（指到价位或读数区间）；
 * 5. 原文链接 —— 新闻原始 URL，最后一行。
 *
 * 为什么必须有这一处：提示词与推送各拼一套，就会出现「模型按 A 段写、推送按 B 段印」——
 * 这周已经因为同一份判据写两遍返工三次。标题、顺序、渲染只有这一份；提示词、推送构造器、
 * 卡片文案都从这里取。
 *
 * 链接的合法性判据**不在这里**：`appendSourceUrl` 已经把它写死（只认 http(s)、裸 URL、
 * 不印空括号），这里只决定「有没有这一段」——没有合法链接就整段不出现，不留标题。
 */
export type NewsInterpretationSectionKey = 'when' | 'what' | 'market' | 'judgement' | 'source'

export const newsInterpretationSectionTitles: Readonly<Record<'zh-CN' | 'en-US', Readonly<Record<NewsInterpretationSectionKey, string>>>> = Object.freeze({
  'zh-CN': Object.freeze({
    when: '什么时候', what: '发生了什么', market: '影响哪个市场', judgement: '我的判断', source: '原文链接'
  }),
  'en-US': Object.freeze({
    when: 'When', what: 'What happened', market: 'Which market it affects', judgement: 'My call', source: 'Source'
  })
})

/** 顺序即口径：渲染、提示词、用例都读这一份。 */
export const newsInterpretationSectionOrder: readonly NewsInterpretationSectionKey[] = Object.freeze([
  'when', 'what', 'market', 'judgement', 'source'
])

/**
 * 第一行固定文案（用户 2026-12-07 原话）。**文案集中在这里**，渲染与提示词都读它，不散落在模板里。
 *
 * 注意它与时间行是两件事：补跑时「刚刚」与真实时刻可能不符，所以第一行按固定文案写、
 * 第二行必须是**真实时刻**——读者自己就能看出先后，我们不替他改事实。
 */
export const newsInterpretationReceivedLine: Readonly<Record<'zh-CN' | 'en-US', string>> = Object.freeze({
  'zh-CN': '刚刚收到消息',
  'en-US': 'Just received'
})

export type NewsInterpretationTextInput = Readonly<{
  /** 段 1 的第二行：真实收到/发布时刻（代码填，模型不写）。 */
  whenText: string
  /** 段 1 的来源名（与时刻同一行，`·` 分隔）；缺省只印时刻。 */
  sourceLabel?: string
  /** 段 2：谁、做了什么、哪家说的。 */
  what: string
  /** 段 3：哪个资产/板块、走什么传导。 */
  market: string
  /** 段 4：方向 + 强度 + 什么情况下这个判断会错。 */
  judgement: string
  /** 段 5：新闻原始链接；不是 http(s) 就不出这一段。 */
  sourceUrl?: string
}>

/**
 * 按固定五段渲染成纯文本（卡片与推送共用）。
 *
 * 段与段之间一个空行；段内不换行（推送里换行会被某些渠道折叠）。段 5 只在链接合法时出现，
 * 且**不带**「（暂无）」这类占位——宁可少一段，也不印一个点了没用的东西。
 */
export function renderNewsInterpretationText(
  input: NewsInterpretationTextInput,
  language: 'zh-CN' | 'en-US'
): string {
  const titles = newsInterpretationSectionTitles[language]
  const whenLine = [input.whenText.trim(), input.sourceLabel?.trim()].filter(Boolean).join(' · ')
  const bodies: Partial<Record<NewsInterpretationSectionKey, string>> = {
    when: whenLine,
    what: input.what.trim(),
    market: input.market.trim(),
    judgement: input.judgement.trim()
  }
  // 段 1 第一行是固定文案（用户 2026-12-07），第二行才是真实时刻——补跑也不会把「刚刚」写进时间行。
  const firstLine = newsInterpretationReceivedLine[language]
  const sections: string[] = []
  for (const key of newsInterpretationSectionOrder) {
    if (key === 'source') continue
    const body = bodies[key] ?? ''
    if (body.length === 0) continue
    sections.push(key === 'when' ? `${firstLine}\n${body}` : `${titles[key]}\n${body}`)
  }
  // 段 5：链接合法性判据就一个实现（`appendSourceUrl`）。它没贴出 URL 就说明这不合法，
  // 那一段整段不出现——不留标题、不留空括号、不留占位。
  const withSource = appendSourceUrl(titles.source, input.sourceUrl)
  if (withSource !== titles.source) sections.push(withSource)
  return sections.join('\n\n')
}

/**
 * 提示词里的一句话：把五段与结构化字段绑死，模型只写 2/3/4 的内容。
 *
 * 与渲染共用同一份标题与顺序——标题改一次，提示词跟着变，不会出现「提示词写 A、推送印 B」。
 */
export function newsInterpretationShapeRule(language: 'zh-CN' | 'en-US'): string {
  const titles = newsInterpretationSectionTitles[language]
  return language === 'zh-CN'
    ? [
        `**最终正文按固定五段写，顺序不许变**（卡片与推送印的就是这五段）：`,
        `1. ${titles.when}：由代码填（发布时刻），你不要写；`,
        `2. ${titles.what}：一句话——谁、做了什么、哪家说的；`,
        `3. ${titles.market}：哪个资产或板块、走什么传导；`,
        `4. ${titles.judgement}：方向 + 强度 + **什么情况下这个判断会错**（指到具体价位或读数区间，不许写「注意风险」）；`,
        `5. ${titles.source}：由代码填新闻原始链接，你不要写、也不要编 URL。`
      ].join('\n')
    : [
        '**The final text has exactly five sections, in this order** (the card and the push print these):',
        `1. ${titles.when}: filled by code (publication time); do not write it.`,
        `2. ${titles.what}: one sentence — who did what, said by whom.`,
        `3. ${titles.market}: which asset or sector, through which transmission.`,
        `4. ${titles.judgement}: direction, strength, and **what would prove this wrong** (a specific price level or reading range; never "watch out for risk").`,
        `5. ${titles.source}: code fills the original link; do not write or invent a URL.`
      ].join('\n')
}

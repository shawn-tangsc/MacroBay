import { formatShellInstant } from '@platform/ui/time/shellTimeFormat'
import { appendSourceUrl } from './analysisConclusionText'
import { newsInterpretationTemplateText } from '../../../contracts/newsInterpretationTemplateText'

/**
 * 舆情解读的**最终标准文案**（用户 2026-12-07 定，卡片与手机推送同一份）。
 *
 * 固定五段，顺序不许变：
 * 1. 什么时候 —— 收到/发布时间，**由代码填**（模型不写，也不许改写）；
 * 2. 发生了什么 —— 谁、做了什么、哪家说的；
 * 3. 影响哪个市场 —— 哪个资产/板块 + 传导路径；
 * 4. 什么情况下这个看法会变 —— 只放作废条件（方向与强度是内部标签，不进正文）；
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

/**
 * 五段标题：**唯一定义在 contracts**（服务侧模板与桌面文案表引用同一个值）。
 * 在这里只做一次窄化转出，不复制字面量。
 */
export const newsInterpretationSectionTitles: Readonly<Record<'zh-CN' | 'en-US', Readonly<Record<NewsInterpretationSectionKey, string>>>> =
  newsInterpretationTemplateText.sectionTitles

/** 顺序即口径：渲染、提示词、用例都读这一份。 */
export const newsInterpretationSectionOrder: readonly NewsInterpretationSectionKey[] = Object.freeze([
  'when', 'what', 'market', 'judgement', 'source'
])

/**
 * 第一行固定文案：**唯一定义在 contracts**（`newsInterpretationTemplateText.receivedLine`），
 * 模板、提示词与桌面文案表引用同一个值。
 *
 * 注意它与时间行是两件事：补跑时「刚刚」与真实时刻可能不符，所以第一行按固定文案写、
 * 第二行必须是**真实时刻**——读者自己就能看出先后，我们不替他改事实。
 */
export const newsInterpretationReceivedLine: Readonly<Record<'zh-CN' | 'en-US', string>> =
  newsInterpretationTemplateText.receivedLine

/**
 * 段 1 第二行说的是**新闻里那件事的发生时间**（用户 2026-12-07 纠正），不是新闻发布时间。
 *
 * 正文写明了时点就写出来（能按发布时间换算就换算，换算不确定就照原文写）；正文没写就由模板
 * 印固定句 `eventTimeMissing`。**绝不许拿发布时间顶上**——那是编事实。
 */
export type NewsInterpretationTextInput = Readonly<{
  /**
   * 「出处 · 发布」那一段（用户 2026-12-14）：谁先报的、几点发的。
   * 由调用方拼好（来源展示名 + 读者时区的发布时刻）；没东西可写就不传，整段不出现。
   */
  publicationText?: string
  /**
   * 正文最第一行的素材 id（用户 2026-12-14）：`素材 id：item-…`，在「刚刚收到消息」之前。
   * 放在首行是为了复制转发时第一眼就能拿到；与末端的 reasonSuffix 不并存（那半已撤）。
   */
  materialIdText?: string
  /**
   * 新闻标题（用户 2026-12-09）：与固定句**同一行**，`刚刚收到消息：<标题>`。
   * 标题单独掉到下一行会被读成两句话；没有标题就只印固定句。
   */
  title?: string
  /** 事件发生时间：模型从正文抽出的「原文表述」，或已换算好的可读时刻；没写就不传。 */
  eventTimeText?: string
  /** 来源名（与事件时间同一行，`·` 分隔，如「币安广场」）。 */
  sourceLabel?: string
  /**
   * @deprecated 过渡签名，只为还没切过来的调用方编译得过（AI分析 正在跟着改）。
   * **一律忽略**：里面是发布时间，印出来就是编事实。切完即删。
   */
  when?: Readonly<{ kind: 'published' | 'received'; text: string }>
  /** @deprecated 同上，忽略。 */
  whenText?: string
  /** 段 2：谁、做了什么、哪家说的。 */
  what: string
  /** 段 3：哪个资产/板块、走什么传导。 */
  market: string
  /** 段 4：方向 + 强度 + 什么情况下这个判断会错。 */
  judgement: string
  /**
   * 「建议深评」那一块（用户 2026-12-15）：判读建议深评时，理由跟正文一起推给读者。
   *
   * 传了就有这一块（没理由时只印标题），不传就整块不出现——**缺席与空串是两件事**：
   * 缺席＝这次没有「建议深评」这个结论；空串＝建议了但模型没给理由，读者仍该看到这条建议。
   * 理由原样印，不改写、不截断。
   */
  deepReviewText?: string
  /** 段 5：新闻原始链接；不是 http(s) 就不出这一段。 */
  sourceUrl?: string
}>

/**
 * 结构化记录里的事件发生时间 → 段 1 第二行的那一句。
 *
 * - 有可换算的 `instant`：印格式化后的时刻，并把**原文表述**括在后面（读者能核对我们没编）；
 * - 只有原文表述：照原文印；
 * - 都没有：返回 `undefined`，由模板印固定句「新闻未写明事件发生时间」。
 *
 * **发布时间永远不进这里**——口径是「新闻里那件事什么时候发生」。
 */
export function newsEventTimeText(
  eventTime: Readonly<{ text?: string; instant?: string }> | undefined,
  context: Readonly<{ timeZone: string; language: 'zh-CN' | 'en-US' }>
): string | undefined {
  const text = eventTime?.text?.trim() ?? ''
  const instant = eventTime?.instant?.trim() ?? ''
  if (instant.length > 0 && Number.isFinite(Date.parse(instant))) {
    const formatted = formatShellInstant(instant, { timeZone: context.timeZone, precision: 'minute' })
    return text.length === 0 ? formatted : `${formatted}（${text}）`
  }
  return text.length === 0 ? undefined : text
}

/**
 * 来源名清洗（用户 2026-12-09）：`CoinDesk RSS` → `CoinDesk`。
 *
 * RSS/News/Feed 是我们采集方式的尾巴，不是读者认识的那个来源。规则只此一处；
 * 清洗后为空就不显示来源行，绝不回落成内部 id。
 */
// 只剥**采集方式**的尾巴：`RSS` / `Feed` / 中文那几个，以及大写的 `News`（`CoinDesk News Feed`）。
// 小写 `news` 可能是来源自己的名字（`Binance Square news` 是注册表里的展示名），剥了就是改人家名字。
const SOURCE_SUFFIX = /\s*(?:RSS|Feed|新闻流|快讯)\s*$/iu
const SOURCE_SUFFIX_CASED = /\s+News\s*$/u

export function cleanNewsSourceName(label: string | undefined): string | undefined {
  let value = label?.trim() ?? ''
  if (value.length === 0) return undefined
  // 可能连着好几个尾巴（`CoinDesk News Feed`）：循环剥到不再命中。
  while (SOURCE_SUFFIX.test(value) || SOURCE_SUFFIX_CASED.test(value)) {
    value = value.replace(SOURCE_SUFFIX, '').replace(SOURCE_SUFFIX_CASED, '').trim()
  }
  return value.length === 0 ? undefined : value
}

/**
 * 判断段的数字格式化：百分比最多两位小数（用户 2026-12-09：`5.5099%` 这种没有意义）。
 * 只动显示位数，不改数值含义；不是百分比的数字不碰。
 */
export function normalizePercentText(text: string): string {
  // 按四舍五入收到两位：`5.5099%` → `5.51%`（截断会变 5.50%，差一位读起来就是另一个数）。
  return text.replace(/(\d+\.\d{2,})\s*%/gu, (_whole, number: string) => `${Number(number).toFixed(2)}%`)
}

/** 内部来源 id 的形状：全小写、短横线分段、没有空格与中文。 */
const INTERNAL_SOURCE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)+$/u

/**
 * 来源显示名：**绝不把内部 id 印给读者**（用户 2026-12-08 截图里出现了 `binance-square-news`）。
 *
 * 调用方应当传展示名；万一传了 id，这里按形状识别后**直接不显示来源**——宁可少一行，
 * 也不让读者看见内部 slug。真正的短名表（如「币安广场」）还没有，等它落地只需在这里查表。
 */
export function newsSourceDisplayName(label: string | undefined): string | undefined {
  const value = label?.trim()
  if (value === undefined || value.length === 0) return undefined
  return INTERNAL_SOURCE_ID.test(value) ? undefined : value
}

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
  // 段 1 第二行：事件发生时间 + 来源。**正文没写时间就整段不说**（用户 2026-12-08：
  // 「没说明时间，就不要具体说了」）——不再印「未写明」这类话。
  // 传来的 `when` / `whenText` 是发布时间，**一律不印**（印了就是把发布说成事件发生）。
  const eventTime = input.eventTimeText?.trim()
  // 先判「这是不是内部 id」（是就不显示，不许回落），再剥采集尾巴——顺序反了会把
  // `binance-square-news` 剥成 `binance-square-`，反而绕过 id 识别印上屏。
  const labelledSource = newsSourceDisplayName(input.sourceLabel)
  const sourceName = labelledSource === undefined ? undefined : newsSourceDisplayName(cleanNewsSourceName(labelledSource))
  const whenLine = [eventTime, sourceName].filter(Boolean).join(' · ')
  const bodies: Partial<Record<NewsInterpretationSectionKey, string>> = {
    when: whenLine,
    // 正文里不许出现 markdown 链接语法（2026-12-13 截图印出了 `[链捕手](url)`）：只留可读的文字。
    what: stripMarkdownLinks(input.what).trim(),
    market: stripMarkdownLinks(input.market).trim(),
    judgement: stripMarkdownLinks(input.judgement).trim()
  }
  // 段 1 第一行是固定文案（用户 2026-12-07），第二行才是真实时刻——补跑也不会把「刚刚」写进时间行。
  const firstLine = newsInterpretationReceivedLine[language]
  // 判断段只把百分数收成两位小数；**不截断**（2026-12-13 用户截图：硬切会把作废条件切成半句）。
  // 长度约束在提示词里（一段 ≤60 字、必须是一句完整的话），代码不做显示裁剪。
  if (bodies.judgement !== undefined && bodies.judgement.length > 0) {
    bodies.judgement = normalizePercentText(stripJudgementLead(bodies.judgement))
  }
  const sections: string[] = []
  // 素材 id 是**正文最第一行**（用户 2026-12-14）：复制/转发时第一眼就在，不用翻到末尾。
  const materialLine = stripMarkdownLinks(input.materialIdText ?? '').trim()
  if (materialLine.length > 0) sections.push(materialLine)
  // 标题末尾若粘着来源名（采集器把「标题 来源」拼成一条），把它剥下来，来源走自己那一行。
  const headlineText = sourceName === undefined
    ? stripMarkdownLinks(input.title ?? '').trim()
    : stripMarkdownLinks(input.title ?? '').trim().replace(new RegExp(`\\s*${sourceName.replace(/[.*+?^${}()|[\]\\]/gu, '$&')}\\s*$`, 'u'), '').trim()
  // 「出处 · 发布」紧跟「发生了什么」（用户 2026-12-14）：谁先报的、几点发的。
  // 它不占五段标题里的任何一格；没东西可写就整段不出现（不写「未知时间」，也不留空行）。
  // 单独成函数：哪怕「发生了什么」被去重/占位规则整段拿掉，这一段也照样按位置出现。
  const pushPublication = (): void => {
    const publication = stripMarkdownLinks(input.publicationText ?? '').trim()
    if (publication.length > 0) sections.push(publication)
  }
  for (const key of newsInterpretationSectionOrder) {
    if (key === 'source') continue
    const body = bodies[key] ?? ''
    // 段 1 永远在（固定文案「刚刚收到消息」），其余段没内容就整段不出现。
    if (body.length === 0 && key !== 'when') continue
    // 「发生了什么」不许复述标题（用户 2026-12-09）：标题已经说过的事，这一段不再说一遍。
    if (key === 'what' && headlineText.length > 0 && repeatsHeadline(body, headlineText)) { pushPublication(); continue }
    // 只有标题、没读到正文时，这段只剩我们自己让模型写的那句空话——整段不出现，不拿占位凑段。
    if (key === 'what' && isFillerOnly(body)) { pushPublication(); continue }
    // 段 1 没有第二行（没时间也没来源）时只印固定文案，不留空行。
    sections.push(key === 'when' ? whenSection(firstLine, headlineText, body) : `${titles[key]}\n${body}`)
    if (key === 'what') pushPublication()
  }
  // 「建议深评」（用户 2026-12-15）：只在判读建议深评时才出现，位置紧跟第四段、在原文链接之前。
  // 传了就有这一块；没有理由就只留标题，不留空行、不写占位。
  if (input.deepReviewText !== undefined) {
    const reason = stripMarkdownLinks(input.deepReviewText).trim()
    sections.push(reason.length === 0
      ? newsInterpretationTemplateText.deepReviewTitle[language]
      : `${newsInterpretationTemplateText.deepReviewTitle[language]}\n${reason}`)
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
        `4. ${titles.judgement}：只写**什么情况下这个看法会变**（一句完整的话、≤60 字，指到具体事件或读数区间，不许写「注意风险」）；方向与强度是内部标签，不要写进正文；`,
        `5. ${titles.source}：由代码填新闻原始链接，你不要写、也不要编 URL。`
      ].join('\n')
    : [
        '**The final text has exactly five sections, in this order** (the card and the push print these):',
        `1. ${titles.when}: filled by code (publication time); do not write it.`,
        `2. ${titles.what}: one sentence — who did what, said by whom.`,
        `3. ${titles.market}: which asset or sector, through which transmission.`,
        `4. ${titles.judgement}: only **what would prove this wrong** (one complete sentence, at most 60 characters, pointing at a specific event or reading range; never "watch out for risk"). Direction and strength are internal labels and must not appear in the text.`,
        `5. ${titles.source}: code fills the original link; do not write or invent a URL.`
      ].join('\n')
}

/**
 * 段 1：固定句 + 标题**同一行**（`刚刚收到消息：<标题>`），下面才是时刻/来源那一行。
 * 没有标题就只印固定句；没有时刻也没有来源就不再占一行。
 */
function whenSection(firstLine: string, title: string | undefined, body: string): string {
  const headline = title?.trim() ?? ''
  const head = headline.length === 0 ? firstLine : `${firstLine}：${headline}`
  return body.length === 0 ? head : `${head}\n${body}`
}

/** 这一句是不是把标题又说了一遍（互含即算）：重复的两段读者只会跳着读。 */
function repeatsHeadline(body: string, headline: string): boolean {
  const normalize = (text: string): string => text.replace(/[\s，。、；：！？,.;:!?—–-]/gu, '')
  const left = normalize(body)
  const right = normalize(headline)
  if (left.length === 0 || right.length === 0) return false
  return left.includes(right) || right.includes(left)
}

/** 这一段是不是只剩「仅据标题 / 没有补充」这类占位话：是就整段不出现（用户 2026-12-09）。 */
function isFillerOnly(text: string): boolean {
  const compact = text.replace(/[\s，。、；：！？,.;:!?]/gu, '')
  if (compact.length === 0) return true
  return /^(?:仅据标题|仅有标题|没有补充|正文缺失|暂无补充)/u.test(compact) && compact.length <= 20
}

/**
 * 正文里的 markdown 链接语法 → 只留可读文字（`[链捕手](https://…)` → `链捕手`）。
 *
 * 这是**格式归一，不是判内容**：读者要看到的是「谁说的」，不是一段带括号的链接源码；
 * 真正的链接在段 5 单独一行印。
 */
/**
 * 去掉模型照抄题面写下的那截小标题（`失效条件：如果…` → `如果…`）。
 *
 * 段标题已经说明这一段是什么，再印一遍就是同一句话说两次。只删这一种出现在**开头**的标签，
 * 不动句子本身——这不是改内容，是去掉重复。
 */
export function stripJudgementLead(text: string): string {
  return text.replace(/^\s*(?:失效条件|作废条件|什么情况下这个(?:看法|判断)会变?)\s*[:：]\s*/u, '').trim()
}

export function stripMarkdownLinks(text: string): string {
  return text
    .replace(/!?\[([^\]]+)\]\([^)]*\)/gu, '$1')
    .replace(/!?\[([^\]]+)\]\[[^\]]*\]/gu, '$1')
    .replace(/<((?:https?:\/\/)[^>\s]+)>/gu, '$1')
}

/**
 * 「出处 · 发布」那一段的拼装（用户 2026-12-14）：谁先报的、几点发的。
 *
 * 三种形态走契约表里的三条模板：两个都有 → `出处：来源 · 发布 时刻`；只有来源 → 只写来源；
 * 只有时刻 → `出处：发布 时刻`；两个都没有 → `undefined`（整段不出现，不写「未知时间」）。
 * 时刻由调用方按读者时区格式化好再传（本函数不碰时区，也不手拼日期）。
 */
export function newsPublicationTextOf(input: Readonly<{
  sourceLabel?: string
  publishedAtText?: string
}>, language: 'zh-CN' | 'en-US'): string | undefined {
  const source = input.sourceLabel?.trim() ?? ''
  const time = input.publishedAtText?.trim() ?? ''
  const copy = newsInterpretationTemplateText.publication[language]
  if (source === '' && time === '') return undefined
  if (source === '') return copy.timeOnly.replace('{time}', time)
  if (time === '') return copy.sourceOnly.replace('{source}', source)
  return copy.both.replace('{source}', source).replace('{time}', time)
}

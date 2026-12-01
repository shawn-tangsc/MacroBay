import type { DailyBriefingDocument } from './dailyBriefing'

/**
 * 页头那一句「今天开不开市」——**两个文字出口共用这一处**。
 *
 * 海报（导出图）和复制文本/推送是同一份日报的几个出口：谁也不能各自拼一句，否则读者把图发出去
 * 和把文字发出去会看到两种说法。所以句子的拼法只在这里写一次：结构拆成「主句 + 名字 + 尾句」，
 * 文字出口把三段拼成一行（`briefingSessionLine`），海报按样式分别渲染（名字用次档小字）。
 * 文案只从文案表来，渲染处只负责摆位置与样式。
 *
 * 四种日型（用户 2026-11-28 定）：
 * - **非交易日也印**：读者周六打开看到的是上一场收盘，什么都不说他就会当成今天的盘。周末的原因
 *   用文案表里「周末」这个词，交易所确认的休市日才用源给的假日名。
 * - 休市那句**永远**带「加密照常交易」：休市只是美股，加密 24/7。
 * - 半日市带交易所当地的收盘时刻，句子自己写明「美东时间」。这是交易所时区的事实，
 *   **不经读者时区换算**——换算过就会被读成别的钟点。
 * - 非交易日再带半句「美股读数取哪一天的收盘」；没有那个日期就不印这半句。
 *
 * 名字是源给的英文原名（联邦名优先、交易所名兜底，兜底在闭市表那一次读里做完），这里不翻译、
 * 也不查任何节日名表：给节日建一张 i18n 键表，新节日第一天就会缺名。名字在版面上是**次一档的
 * 小字**（界面设计 2026-11-28），所以它单独成槽，不并进主句的同一个字符串里。
 *
 * **三种出口逐字相同**（2026-11-28 改口径，旧的那条作废）：名字与括号一起印，海报只是把这一段
 * 降到次档小字。旧口径写着「海报不带括号、纯文本带括号」，理由是版式区分——它没想到中文周末，
 * 原因只有两个字，不带括号时靠空格断句会读成「今日美股休市 周末」。版式只改字号，不省标点。
 */
export type BriefingSessionCopy = Readonly<{
  closed: string
  cryptoOpen: string
  earlyClose: string
  earlyCloseAt: string
  lateOpen: string
  /** 名字的包装（全角/半角括号由文案表定），三种日型共用一条。 */
  namePart: string
  /** 周末那个词：不是节日名，由文案表给，数据里只留 `weekend: true`。 */
  weekendWord: string
  /** 非交易日的半句：美股读数是哪一天的收盘（`{date}` 由交易所当地日历日给，形如 `11-27`）。 */
  readingsDate: string
}>

/** 三段结构：主句、名字（可能缺席）、尾句（可能为空串）。 */
export type BriefingSessionParts = Readonly<{
  before: string
  name?: string
  after: string
}>

/** 「句内并列」的分隔符：与海报其它句子的写法一致，不另造一种。 */
const PART_SEPARATOR = ' · '

/** 交易所当地的月日（`11-27`）。**不做时区换算**：文档里存的就是交易所那一场的日历日。 */
export function sessionReadingsDate(iso: string): string {
  return iso.length >= 10 ? iso.slice(5, 10) : iso
}

export function briefingSessionParts(
  session: NonNullable<DailyBriefingDocument['session']>,
  copy: BriefingSessionCopy
): BriefingSessionParts {
  // 名字槽：源给的假日名优先；周末没有名字，用文案表那个词——两者不许互相顶替。
  const name = session.name ?? (session.weekend === true ? copy.weekendWord : undefined)
  const readings = session.readingsDate === undefined
    ? undefined
    : copy.readingsDate.replace('{date}', sessionReadingsDate(session.readingsDate))
  const after = (parts: readonly (string | undefined)[]): string =>
    parts.filter((part): part is string => part !== undefined && part !== '').join(PART_SEPARATOR)
  if (session.dayType === 'closed') {
    return Object.freeze({ before: copy.closed, ...(name === undefined ? {} : { name }), after: after([copy.cryptoOpen, readings]) })
  }
  if (session.dayType === 'early-close') {
    const at = session.closeLocal === undefined ? undefined : copy.earlyCloseAt.replace('{time}', session.closeLocal)
    return Object.freeze({ before: copy.earlyClose, ...(name === undefined ? {} : { name }), after: after([at, readings]) })
  }
  return Object.freeze({ before: copy.lateOpen, ...(name === undefined ? {} : { name }), after: after([readings]) })
}

/** 文字出口（复制文本、推送）用的那一行：主句 + 名字 + 尾句。 */
export function briefingSessionLine(
  session: NonNullable<DailyBriefingDocument['session']>,
  copy: BriefingSessionCopy
): string {
  const parts = briefingSessionParts(session, copy)
  const name = parts.name === undefined ? '' : copy.namePart.replace('{name}', parts.name)
  return `${parts.before}${name}${parts.after === '' ? '' : `${PART_SEPARATOR}${parts.after}`}`
}
import type { DailyBriefingDocument } from './dailyBriefing'

/**
 * 页头那一句「今天开不开市」——**两个出口共用这一处**。
 *
 * 海报（导出图）和复制文本是同一份日报的两个出口：谁也不能各自拼一句，否则读者把图发出去
 * 和把文字发出去会看到两种说法。所以句子的拼法只在这里写一次：结构拆成「主句 + 名字 + 尾句」，
 * 文字出口把三段拼成一行（`briefingSessionLine`），海报按样式分别渲染（名字用次档小字）。
 * 文案只从文案表来，渲染处只负责摆位置与样式。
 *
 * 三条口径：
 * - 休市那句**永远**带「加密照常交易」：休市只是美股，加密 24/7；少这半句，读者会把整张简报
 *   读成「今天没有行情」。
 * - 半日市带交易所当地的收盘时刻，句子自己写明「美东时间」。这是交易所时区的事实，
 *   **不经读者时区换算**——换算过就会被读成别的钟点（这行不走统一时刻格式化，正是为此）。
 * - 延后开市没有时刻就不编一个：源没给，句子就只说「开市延后」。
 *
 * 名字是源给的英文原名（联邦名优先、交易所名兜底，兜底在闭市表那一次读里做完），这里不翻译、
 * 也不查任何节日名表：给节日建一张 i18n 键表，新节日第一天就会缺名。名字在版面上是**次一档的
 * 小字**（界面设计 2026-11-28），所以它单独成槽，不并进主句的同一个字符串里。
 *
 * **两种写法的差别是有意的，别「修」成一致**：海报用版式（次档小字、无括号）区分名字与主句，
 * 纯文本（复制、推送）没有样式槽，只能靠括号（`namePart`）。词与判断都只有一处，括号只是
 * 纯文本对版式的替代；强制两边都带括号，等于用标点重复表达版式已经说过的事。
 */
export type BriefingSessionCopy = Readonly<{
  closed: string
  cryptoOpen: string
  earlyClose: string
  earlyCloseAt: string
  lateOpen: string
  /** 名字的包装（全角/半角括号由文案表定），三种日型共用一条。 */
  namePart: string
}>

/** 三段结构：主句、名字（可能缺席）、尾句（可能缺席）。 */
export type BriefingSessionParts = Readonly<{
  head: string
  name?: string
  tail?: string
}>

/** 「句内并列」的分隔符：与海报其它句子的写法一致，不另造一种。 */
const PART_SEPARATOR = ' · '

export function briefingSessionParts(
  session: NonNullable<DailyBriefingDocument['session']>,
  copy: BriefingSessionCopy
): BriefingSessionParts {
  const name = session.name
  if (session.dayType === 'closed') {
    return Object.freeze({ head: copy.closed, ...(name === undefined ? {} : { name }), tail: copy.cryptoOpen })
  }
  if (session.dayType === 'early-close') {
    return Object.freeze({
      head: copy.earlyClose,
      ...(name === undefined ? {} : { name }),
      ...(session.closeLocal === undefined ? {} : { tail: copy.earlyCloseAt.replace('{time}', session.closeLocal) })
    })
  }
  return Object.freeze({ head: copy.lateOpen, ...(name === undefined ? {} : { name }) })
}

/** 文字出口（复制文本、推送）用的那一行：主句 + 名字 + 尾句。 */
export function briefingSessionLine(
  session: NonNullable<DailyBriefingDocument['session']>,
  copy: BriefingSessionCopy
): string {
  const parts = briefingSessionParts(session, copy)
  const name = parts.name === undefined ? '' : copy.namePart.replace('{name}', parts.name)
  return `${parts.head}${name}${parts.tail === undefined ? '' : `${PART_SEPARATOR}${parts.tail}`}`
}
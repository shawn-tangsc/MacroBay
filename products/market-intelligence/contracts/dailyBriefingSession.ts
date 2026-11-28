import type { DailyBriefingDocument } from './dailyBriefing'

/**
 * 页头那一句「今天开不开市」——**两个出口共用这一处**。
 *
 * 海报（导出图）和复制文本是同一份日报的两个出口：谁也不能各自拼一句，否则读者把图发出去
 * 和把文字发出去会看到两种说法。所以句子的拼法只在这里写一次，文案只从文案表来
 * （`DailyBriefingText.session`），渲染处只负责摆位置与样式。
 *
 * 三条口径：
 * - 休市那句**永远**带「加密照常交易」：休市只是美股，加密 24/7；少这半句，读者会把整张简报
 *   读成「今天没有行情」。
 * - 半日市带交易所当地的收盘时刻，句子自己写明「美东时间」。这是交易所时区的事实，
 *   **不经读者时区换算**——换算过就会被读成别的钟点（这行不走统一时刻格式化，正是为此）。
 * - 延后开市没有时刻就不编一个：源没给，句子就只说「延后」。
 *
 * 名字是源给的英文原名（联邦名优先、交易所名兜底，兜底在闭市表那一次读里做完），这里不翻译、
 * 也不查任何节日名表：给节日建一张 i18n 键表，新节日第一天就会缺名。
 */
export type BriefingSessionCopy = Readonly<{
  closed: string
  closedNamed: string
  cryptoOpen: string
  earlyClose: string
  earlyCloseNamed: string
  earlyCloseAt: string
  lateOpen: string
  lateOpenNamed: string
}>

/** 「句内并列」的分隔符：与海报其它句子的写法一致，不另造一种。 */
const PART_SEPARATOR = ' · '

export function briefingSessionLine(
  session: NonNullable<DailyBriefingDocument['session']>,
  copy: BriefingSessionCopy
): string {
  const name = session.name
  if (session.dayType === 'closed') {
    const closed = name === undefined ? copy.closed : copy.closedNamed.replace('{name}', name)
    return `${closed}${PART_SEPARATOR}${copy.cryptoOpen}`
  }
  if (session.dayType === 'early-close') {
    const base = name === undefined ? copy.earlyClose : copy.earlyCloseNamed.replace('{name}', name)
    const at = session.closeLocal === undefined ? '' : `${PART_SEPARATOR}${copy.earlyCloseAt.replace('{time}', session.closeLocal)}`
    return `${base}${at}`
  }
  return name === undefined ? copy.lateOpen : copy.lateOpenNamed.replace('{name}', name)
}
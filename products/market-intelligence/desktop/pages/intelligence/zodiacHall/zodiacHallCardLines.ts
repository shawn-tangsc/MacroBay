import type { WorkLogListItem } from '../../../../service/intelligence/store/workLogReader'

/**
 * 殿卡片的一条数据行（Chief 2026-12-11）：`{period} · {releasedOn} · {summary}`。
 *
 * 边界：
 * 1. **只搬槽位与分隔符**，不往句子里加词；摘要那句话归写侧的 `payload.summary`。
 * 2. **缺摘要整行不渲染**，期次与发布日不单独成行（一条没有「预期什么」的期次，读者用不上）。
 * 3. 三条槽位各缺各不印：空白不算有值，不留空槽、不留连续分隔符。
 * 4. 没有期次/发布日的普通行返回 `null`，由原来的摘要行接管——同一句摘要不画两遍。
 */
export type ZodiacHallCardSource = Pick<WorkLogListItem, 'titleParams' | 'summary'>

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

export function broadcastSummaryLineOf(item: ZodiacHallCardSource): string | null {
  const summary = textOf(item.summary)
  if (summary === '') return null
  const period = textOf(item.titleParams.period)
  const releasedOn = textOf(item.titleParams.releasedOn)
  if (period === '' && releasedOn === '') return null
  return [period, releasedOn, summary].filter((part) => part !== '').join(' · ')
}

/**
 * 卡片标题行（Chief 2026-12-11）：标题键解析出来的是「干支 · 场所 · 动作〈对象〉」，
 * 而卡片头已经写了「干支 · 场所」，所以这里把重复的前缀剪掉，标题行只留动作与对象。
 * 无对象/占位文本一律返回空串——**不渲染这一行**，也不写「没有记录内容」这种空话。
 */
export function cardTitleOf(input: Readonly<{
  titleText: string
  roleTitle?: string
  unavailable: readonly string[]
}>): string {
  const text = input.titleText.trim()
  if (text === '') return ''
  if (input.unavailable.some((token) => text.includes(token))) return ''
  const who = (input.roleTitle ?? '').trim()
  if (who === '') return text
  const prefix = `${who} · `
  return text.startsWith(prefix) ? text.slice(prefix.length).trim() : text
}

/**
 * 动作词（用户 2026-12-11 定行业口径，Chief 落表）：**只在一处**——i18n 的
 * `workLog.hall.action.<actorKey>`，十二只各一条、中英同笔。卡片头把它接在「干支 · 场所」后面，
 * 所以标题行不再重复场所，也不再出现「写帖」「新闻分析」这类口语/旧词。
 */
export const CARD_ACTION_ACTORS = [
  'rat', 'ox', 'tiger', 'rabbit', 'dragon', 'snake', 'horse', 'goat', 'monkey', 'rooster', 'dog', 'pig'
] as const

/** 卡片头第一行 =「干支 · 场所」+ ` · ` + 动作；动作取不到（词表缺项）就只画到场所，不编一个词。 */
export function cardHeadOf(input: Readonly<{ roleTitle: string; action: string }>): string {
  const role = input.roleTitle.trim()
  const action = input.action.trim()
  if (action === '') return role
  return `${role} · ${action}`
}

/**
 * 第二行只放**对象**（新闻标题 / 事件名 / 品种+数值）。没有对象、或是占位文本 → 空串，
 * 整行不渲染；这一行不许再出现干支与场所（第一行已经写了）。
 */
export function cardSubjectOf(input: Readonly<{
  object: unknown
  roleTitle?: string
  unavailable: readonly string[]
  /** 句式渲染（i18n 一处，12 只各一条）：`{object}` 填进去就成一句人话。 */
  sentence?: (object: string) => string
}>): string {
  const text = typeof input.object === 'string' ? input.object.trim() : ''
  if (text === '') return ''
  if (input.unavailable.some((token) => text.includes(token))) return ''
  const who = (input.roleTitle ?? '').trim()
  // 对象里若误带了「干支 · 场所」前缀，先剪掉——第二行不许再重复第一行。
  const bare = who !== '' && text.startsWith(`${who} · `) ? text.slice(who.length + 3).trim() : text
  if (bare === '') return ''
  return input.sentence === undefined ? bare : input.sentence(bare).trim()
}

/** 动作/句式词表的键前缀（对象表不是句子，不该进 `HALL_TEXT_KEYS`）。 */
export const CARD_ACTION_KEY_PREFIX = 'pages.intelligence.portal.dashboard.workLog.hall.action'
export const CARD_SUBJECT_KEY_PREFIX = 'pages.intelligence.portal.dashboard.workLog.hall.subject'

/**
 * 一张卡的两行（用户 2026-12-11，抽出来只为让组件不再长）：
 * 第一行「干支 · 场所 · 动作」，第二行「句式 + 对象」（没有对象就空着，整行不渲染）。
 * 词表缺项时按「不接」处理——绝不把键名当词上屏。
 */
export function cardHeadAndSubjectOf(input: Readonly<{
  actorKey: string
  roleTitle: string
  titleParams?: Record<string, unknown>
  resolve: (key: string, vars?: Record<string, string>) => string
  unavailable: readonly string[]
}>): Readonly<{ head: string; subject: string }> {
  const suffix = input.actorKey.replace('zodiac-', '')
  const actionKey = `${CARD_ACTION_KEY_PREFIX}.${suffix}`
  const subjectKey = `${CARD_SUBJECT_KEY_PREFIX}.${suffix}`
  const actionText = input.resolve(actionKey)
  const subjectText = input.resolve(subjectKey)
  return Object.freeze({
    head: cardHeadOf({ roleTitle: input.roleTitle, action: actionText === actionKey ? '' : actionText }),
    subject: subjectText === subjectKey
      ? ''
      : cardSubjectOf({
        object: input.titleParams?.object,
        roleTitle: input.roleTitle,
        unavailable: input.unavailable,
        sentence: (object) => input.resolve(subjectKey, { object })
      })
  })
}

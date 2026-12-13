import { WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE } from '../../../../service/intelligence/store/workLogFacts'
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

/**
 * 失败行第二行的**原因一句**（用户 2026-12-13 真机：列表里只有「关于（申猴 · 重点舆情）的帖子」，没有失败原因）。
 *
 * 口径：
 * 1. 只给终态 failed 的行；成功 / 进行中保持原样（进行中给的是过程话）。
 * 2. 取这一单 payload.detail 的第一句（没有才回落 summary），去掉宿主内部码，一行不换行。
 * 3. 翻不出人话（只剩英文码 / 空的）→ 调用方给的那句「未记录原因」，不许把码直接印上屏。
 * 4. 过长截断，保持一行。
 */
export const FAILED_REASON_MAX = 48

export function failedReasonLineOf(input: Readonly<{
  status: string
  payload?: Readonly<Record<string, unknown>>
  summary?: string
  /** 读不到人话时写这句（i18n，调用方传）。 */
  unrecordedText: string
}>): string {
  if (input.status !== 'failed') return ''
  const detail = typeof input.payload?.detail === 'string' ? input.payload.detail.trim() : ''
  const raw = detail !== '' ? detail : (input.summary ?? '').trim()
  const first = (raw.split(/[。\n]/u)[0] ?? '').trim()
  const cleaned = first
    .replace(/create-room-refused\s*[：:]\s*/giu, '')
    .replace(/\bbot\/refused\b/giu, '')
    .replace(/^[a-z][a-z0-9_-]*\s*[：:]\s*/iu, '')
    .replace(/\s{2,}/gu, ' ')
    .trim()
  // 只剩英文/码 = 翻不出人话，照实说没记到，不印码。
  if (cleaned === '' || !/[\u4e00-\u9fa5]/u.test(cleaned)) return input.unrecordedText
  return cleaned.length > FAILED_REASON_MAX ? `${cleaned.slice(0, FAILED_REASON_MAX)}…` : cleaned
}

/** 动作词表的键前缀（对象表不是句子，不该进 `HALL_TEXT_KEYS`）。 */
export const CARD_ACTION_KEY_PREFIX = 'pages.intelligence.portal.dashboard.workLog.hall.action'
/** 第二行只用这一条共享句式：`「{object}」`——十二只同一句，动作已经在头行（用户 2026-12-12）。 */
export const CARD_SUBJECT_KEY = 'pages.intelligence.portal.dashboard.workLog.hall.subject'

/**
 * 一张卡的两行（用户 2026-12-11，抽出来只为让组件不再长）：
 * 第一行「干支 · 场所 · 动作」，第二行只有对象（没有对象整行不渲染）。
 * 第二行不再重复动作词：头行已经写了「新闻分析」，再说「进行情报研判」就是同一句话两遍。
 * 词表缺项时按「不接」处理——绝不把键名当词上屏。
 */
export function cardHeadAndSubjectOf(input: Readonly<{
  actorKey: string
  roleTitle: string
  titleParams?: Record<string, unknown>
  resolve: (key: string, vars?: Record<string, string>) => string
  unavailable: readonly string[]
}>): Readonly<{ head: string; subject: string }> {
  /**
   * 小道童那一行（用户 2026-12-13）：名字写「小道童一卦」，不写内部的 `chief`。
   * 它没有「干支 · 场所」这种身份，所以标题就是名字，后面跟动作。
   */
  if (input.actorKey === 'chief') {
    const action = input.resolve('pages.intelligence.portal.dashboard.workLog.hall.chiefSelfTest')
    /**
     * 小道童那一行的**第二行**放群名：殿列表只显示「有对象或摘要」的行，
     * 这一行没有对象也不该凭空消失（用户 2026-12-13：刷新后它不见了）。
     */
    const room = typeof input.titleParams?.object === 'string' ? input.titleParams.object.trim() : ''
    return Object.freeze({ head: `小道童一卦 · ${action}`, subject: room === '' ? `${action}` : `「${room}」` })
  }
  const suffix = input.actorKey.replace('zodiac-', '')
  const actionKey = `${CARD_ACTION_KEY_PREFIX}.${suffix}`
  const subjectKey = CARD_SUBJECT_KEY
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


/**
 * 同一次工作只留一行（用户 2026-12-12）：同一 `workKey` 取 `seq` 最大的一条。
 *
 * running 与 succeeded 各写一行时，后写的（seq 大）赢；这样列表不会把同一件事汇报两次。
 * 进料侧已经按 revision 折叠过一层，这里是**渲染前再兜一层**——分叉那半没修好时也不至于重复。
 */
export function latestPerWorkKey<T extends Readonly<{ workKey: string; seq: number }>>(
  items: readonly T[]
): readonly T[] {
  const latest = new Map<string, T>()
  for (const item of items) {
    const current = latest.get(item.workKey)
    if (current === undefined || item.seq > current.seq) latest.set(item.workKey, item)
  }
  return items.filter((item) => latest.get(item.workKey) === item)
}

/**
 * 这一行有没有可汇报的内容（用户 2026-12-12：「看不出在干嘛的一律删」）。
 *
 * 只要有对象、摘要、播报数据行、记录数或补记之一，就还有话说；一样都没有（只剩「谁 · 动作 + 已完成」）
 * 就不进列表——详情里仍能查到这次运行。**不写「原文已清理」这类话充当内容**：那是把读不到当内容。
 */
export function isHallItemReportable(input: Readonly<{
  item: Readonly<{
    actorKey: string
    titleParams: Readonly<Record<string, unknown>>
    summary?: string
    recordCount?: number
    detailRef: Readonly<Record<string, unknown>>
  }>
  roleTitle?: string
  resolve: (key: string, vars?: Record<string, string>) => string
}>): boolean {
  const { item } = input
  const subject = cardHeadAndSubjectOf({
    actorKey: item.actorKey,
    roleTitle: input.roleTitle ?? item.actorKey,
    titleParams: item.titleParams,
    resolve: input.resolve,
    unavailable: [WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE]
  }).subject
  if (subject !== '') return true
  if ((item.summary ?? '').trim() !== '') return true
  if (broadcastSummaryLineOf({ titleParams: item.titleParams, summary: item.summary }) !== null) return true
  if (item.recordCount !== undefined) return true
  return item.detailRef.reconciled === true
}

/**
 * 「正在干活」那一行的人话（用户 2026-12-13 截图：屏幕上直接印出了
 * `zodiac-monkey · run:mi-ar-… · preparing` 这种内部标识，读者一个都看不懂）。
 *
 * 只留两样：**谁**（干支 · 场所）+ **在干什么**（六档步骤的中文词）；
 * 内部键、运行 id、步骤码一律不上屏——它们只属于日志。
 */
const ACTIVITY_STEP_KEYS: Readonly<Record<string, string>> = Object.freeze({
  queued: 'pages.intelligence.portal.dashboard.workLog.hall.stepQueued',
  preparing: 'pages.intelligence.portal.dashboard.workLog.hall.stepPreparing',
  analyzing: 'pages.intelligence.portal.dashboard.workLog.hall.stepAnalyzing',
  persisting: 'pages.intelligence.portal.dashboard.workLog.hall.stepPersisting',
  notifying: 'pages.intelligence.portal.dashboard.workLog.hall.stepNotifying',
  recovering: 'pages.intelligence.portal.dashboard.workLog.hall.stepRecovering'
})

export function activityLineOf(input: Readonly<{
  actorKey: string
  roleTitle: string
  step: string
  stalled: boolean
  stalledText: string
  resolve: (key: string, vars?: Record<string, string>) => string
}>): string {
  const who = input.roleTitle.trim() === '' ? input.actorKey : input.roleTitle.trim()
  if (input.stalled) return `${who} · ${input.stalledText}`
  const key = ACTIVITY_STEP_KEYS[input.step]
  const what = key === undefined ? '' : input.resolve(key)
  return what === '' ? who : `${who} · ${what}`
}

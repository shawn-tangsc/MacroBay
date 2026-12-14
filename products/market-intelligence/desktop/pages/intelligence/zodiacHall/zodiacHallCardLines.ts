import { WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE } from '../../../../service/intelligence/store/workLogFacts'
import { isReportableWorkLogOf } from '../../../../service/intelligence/store/workLogListFilter'
import type { WorkLogListItem } from '../../../../service/intelligence/store/workLogReader'
import { HALL_TEXT_KEYS } from './zodiacHallText'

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
/**
 * 第二行一行大约放得下的字数（汉字按 1 个字算）：对象与原因共用一个预算。
 * 原因永远完整，超预算时只压对象（用户 2026-12-14：对象截了还能在详情看全，原因截了就永远读不到）。
 */
export const HALL_SECOND_LINE_MAX = 56

export function failedReasonLineOf(input: Readonly<{
  status: string
  payload?: Readonly<Record<string, unknown>>
  summary?: string
  /** 读不到人话时写这句（i18n，调用方传）。 */
  unrecordedText: string
}>): string {
  /**
   * 终态 failed 与 **refused** 都要带原因（界面设计 2026-12-14）：判「不能出」也是合格结论，
   * 读者行上就要看到那句「不写：<原因>」原话，不用点进抽屉才知道为什么。
   * 成功／进行中保持原样。
   */
  if (input.status !== 'failed' && input.status !== 'refused') return ''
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
  // **不截断**（用户 2026-12-14）：原因截了就永远读不到；放不下由组合函数去压对象、由 CSS 给对象省略号。
  return cleaned
}

/**
 * 失败行第二行的两段结构（用户 2026-12-14 真机：「卡在 巳蛇 · 新闻编辑部…」被列表截成半句）：
 * **对象可以压、原因永远完整**。
 *
 * 压的判据在这里（不是 CSS 量宽，jsdom 里量不出来）：对象与原因共用一个字数预算，
 * 原因按原文占满，剩下的给对象；对象超了就截到预算并标 `objectClipped: true`。
 * 原因那一段永远不出现省略号——渲染层只负责把它 `flex: 0 0 auto` 地整段排出来。
 */
export type HallSecondLine = Readonly<{
  object: string
  /** 对象被压过（已带省略号）：既给样式层，也给用例一个可断的事实。 */
  objectClipped: boolean
  /** 原因：完整原文（无省略号）。 */
  reason: string
}>

export function hallSecondLineOf(input: Readonly<{
  /** 第二行的对象（没有就空串）。 */
  object: string
  /** 失败原因（没有就空串＝不是失败行）。 */
  reason: string
}>): HallSecondLine {
  const reason = input.reason.trim()
  if (reason === '') return Object.freeze({ object: input.object, objectClipped: false, reason: '' })
  const object = input.object.trim()
  if (object === '') return Object.freeze({ object: '', objectClipped: false, reason })
  // 「 · 」占 3 个字；对象至少留 8 个字，否则不如整段丢掉对象、让原因独占一行。
  const budget = HALL_SECOND_LINE_MAX - [...reason].length - 3
  if (budget < 8) return Object.freeze({ object: '', objectClipped: false, reason })
  const chars = [...object]
  if (chars.length <= budget) return Object.freeze({ object, objectClipped: false, reason })
  return Object.freeze({ object: `${chars.slice(0, budget - 1).join('')}…`, objectClipped: true, reason })
}

/** 动作词表的键前缀（对象表不是句子，不该进 `HALL_TEXT_KEYS`）。 */
export const CARD_ACTION_KEY_PREFIX = 'pages.intelligence.portal.dashboard.workLog.hall.action'
/** 第二行只用这一条共享句式：`「{object}」`——十二只同一句，动作已经在头行（用户 2026-12-12）。 */
export const CARD_SUBJECT_KEY = 'pages.intelligence.portal.dashboard.workLog.hall.subject'

/** 通用标题键：这一类的「动作」已经由生肖词表给，不从标题里再切（比如巳蛇的「发稿」）。
 *  专用标题键（播报／取证／解读…）自己带着动作词，头行就跟它走（用户 2026-12-15）。 */
const GENERIC_TITLE_SUFFIX = '.aiAction'

/**
 * 卡头动作词（用户 2026-12-15，第三次报同一处后定）：**优先用行自己的 `titleKey`**，
 * 取不到才回落到 `hall.action.<生肖>`。
 *
 * 为什么不能按生肖写死一个词：同一只丑牛名下有播报、发布解读、网上取证三件事，
 * 写死一个词就全显示「日程播报」，读者看不出这行到底做了什么。
 *
 * 怎么从标题里取动作：标题是「干支 · 场所 · 动作」或「干支 · 动作 · 对象」两种形状。
 * 先剪「干支 · 场所」前缀、再剪对象（第二行已经画了对象），剩下第一段就是动作词。
 * 三种情况**不当作动作词**、回落生肖词表：
 * 1. 通用 `.aiAction` 标题——那一位的行业动作词由词表统一给（`发稿` 不是 `写帖`）；
 * 2. 切出来的是「场所」（标题只有干支 · 场所 · 对象，没有动作）；
 * 3. 切出来像日期/计数（`2026-12-15 版`、`要闻 3 / 事件 2`）——那不是动作。
 */
export function cardActionOf(input: Readonly<{
  actorKey: string
  roleTitle: string
  titleKey?: string
  titleParams?: Readonly<Record<string, unknown>>
  resolve: (key: string, vars?: Record<string, string>) => string
}>): string {
  const suffix = input.actorKey.replace('zodiac-', '')
  const fallbackKey = `${CARD_ACTION_KEY_PREFIX}.${suffix}`
  const fallbackText = input.resolve(fallbackKey)
  const fallback = fallbackText === fallbackKey ? '' : fallbackText.trim()
  const titleKey = input.titleKey?.trim() ?? ''
  if (titleKey === '' || titleKey.endsWith(GENERIC_TITLE_SUFFIX)) return fallback

  const params: Record<string, string> = {}
  for (const [name, value] of Object.entries(input.titleParams ?? {})) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') params[name] = String(value)
  }
  const titleText = input.resolve(titleKey, params).trim()
  if (titleText === '' || titleText === titleKey) return fallback

  const role = input.roleTitle.trim()
  const segments = role.split(' · ').map((part) => part.trim()).filter((part) => part !== '')
  let rest = titleText
  // ① 剪「干支 · 场所」；标题只有干支前缀时退一步只剪干支。
  if (role !== '' && rest.startsWith(`${role} · `)) rest = rest.slice(role.length + 3)
  else if (segments[0] !== undefined && rest.startsWith(`${segments[0]} · `)) rest = rest.slice(segments[0].length + 3)
  // ② 剪对象尾巴（对象在第二行单独画，不许在动作词里再说一遍）。
  const objectText = typeof input.titleParams?.object === 'string' ? input.titleParams.object.trim() : ''
  if (objectText !== '' && rest.endsWith(objectText)) rest = rest.slice(0, rest.length - objectText.length)
  rest = rest.replace(/[\s·]+$/u, '').trim()
  if (rest === '') return fallback

  const candidate = (rest.split(' · ')[0] ?? '').trim()
  if (candidate === '') return fallback
  // ③ 场所不是动作（「行情观察台」「事件监听台」这类，标题里没有第三段）。
  if (segments[1] !== undefined && candidate === segments[1]) return fallback
  // ④ 日期、计数、整句都不是动作；动作词只该是「网上取证」「发布解读」这种短语。
  //    **不按字符数判**（界面设计 2026-12-15）：12 个字符只对中文成立，英文动作短语普遍更长
  //    （"publish interpretation" 22 个字符），按长度截会把 en 下的三类行全压回同一个词。
  //    结构判据三条：含数字/花括号/斜杠、含句子标点（整句而不是短语）、剪完还剩不止一个片段。
  if (/[\d{}/]/u.test(candidate) || /[：:，,。、；;]/u.test(candidate) || rest !== candidate) return fallback
  return candidate
}

/**
 * 一张卡的两行（用户 2026-12-11，抽出来只为让组件不再长）：
 * 第一行「干支 · 场所 · 动作」，第二行只有对象（没有对象整行不渲染）。
 * 第二行不再重复动作词：头行已经写了「新闻分析」，再说「进行情报研判」就是同一句话两遍。
 * 词表缺项时按「不接」处理——绝不把键名当词上屏。
 */
export function cardHeadAndSubjectOf(input: Readonly<{
  actorKey: string
  roleTitle: string
  /** 行自己的标题键：卡头动作词优先从它取（用户 2026-12-15）。 */
  titleKey?: string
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
  const subjectKey = CARD_SUBJECT_KEY
  const actionText = cardActionOf({
    actorKey: input.actorKey,
    roleTitle: input.roleTitle,
    ...(input.titleKey === undefined ? {} : { titleKey: input.titleKey }),
    ...(input.titleParams === undefined ? {} : { titleParams: input.titleParams }),
    resolve: input.resolve
  })
  const subjectText = input.resolve(subjectKey)
  return Object.freeze({
    head: cardHeadOf({ roleTitle: input.roleTitle, action: actionText }),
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
 * 判据不在这里（2026-12-14）：已下推到读口（`reportableOnly`），同一份判据在
 * `workLogListFilter.isReportableWorkLogOf`。这里只把殿的行形状翻译过去，给既有调用方与用例留个壳；
 * 殿渲染前**不再**用它二次筛，否则「读口给了 10 条、殿又筛到 3 条」就是这次的病根。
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
  // roleTitle / resolve 不参与判定：判据只看行自身四样（对象、摘要、记录数、对账）。
  void input.roleTitle
  void input.resolve
  return isReportableWorkLogOf(input.item)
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
  // 角色名与状态条同一处取法：**干支名那一段**（`agentRoles.ts` 的 title 形如「子鼠 · 行情观察台」）。
  // 原样印整串会让同一条记录在一行里出现两个名字；取不到时用中性词，**绝不回落 actorKey**
  // （读者拿到 `zodiac-rat` 这种 slug 做不了任何事，界面设计 2026-12-15 必修②）。
  const zodiac = (input.roleTitle.split(' · ')[0] ?? '').trim()
  const who = zodiac === '' ? input.resolve(HALL_TEXT_KEYS.actorUnknown) : zodiac
  if (input.stalled) return `${who} · ${input.stalledText}`
  const key = ACTIVITY_STEP_KEYS[input.step]
  const what = key === undefined ? '' : input.resolve(key)
  return what === '' ? who : `${who} · ${what}`
}

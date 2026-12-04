import type { NotificationContentByLanguage } from '@platform/notifications/contracts/notificationContracts'

import {
  MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS as IDS,
  notificationEventBodyKey,
  notificationEventReasonKey,
  notificationEventTitleKey,
  notificationEventVariantKey
} from '../../../contracts/notificationEventKeys'
import { marketIntelligenceNotificationCopy } from '../../../desktop/shared/i18n/text/notifications'
// 页头那句「今天开不开市」的文案就这一张表：海报、复制文本、推送三处共用，不许各自抄一份句子。
import { dailyBriefingText } from '../../../desktop/shared/i18n/text/pages/dailyBriefing'
import { briefingSessionLine } from '../../../contracts/dailyBriefingSession'
// 「日报已生成」标题开头那枚徽记的值**只取这一份**（用户 2026-12-03：徽记不许自己写一份）。
// 表在分析推送那边，是同一个产品的唯一真源；这里只读取，不复制 emoji / 干支。
import { analysisConclusionPushBadges, analysisConclusionPushPolicy } from '../analysis/analysisConclusionPush'
import type { DailyBriefingDocument, DailyBriefingLocale } from '../../../contracts/dailyBriefing'

/**
 * 日报三条通知的**成品句子**（契约 v2.56）：源头把骨架填成话，平台只挑一份发。
 *
 * 骨架不在这里另写一份——句子仍取自产品文案表（`text/notifications.ts`），旧记录的读取路径也用它；
 * 这个文件只负责「取骨架 + 填事实」，所以改措辞仍然只有一处。
 *
 * 平台手里不再有「缺哪一格」这回事：填不出来的值按空串处理（句子照样通顺），而**缺整份语言**才是
 * 源头没拼完，由提交回执 `copy-missing` 拒收。
 */

const copy = marketIntelligenceNotificationCopy

function fill(template: string | undefined, values: Readonly<Record<string, string>>): string {
  if (template === undefined) return ''
  return template.replace(/\{(\w+)\}/gu, (match, name: string) => values[name] ?? match)
}

function sentence(language: DailyBriefingLocale, key: string, values: Readonly<Record<string, string>> = {}): string {
  const table = copy[language] as Readonly<Record<string, string | undefined>>
  return fill(table[key], values)
}

/** 读者看到的「哪一期」三件：日期、时刻、这一期的语言词。 */
export type EditionMoment = Readonly<{ date: string; time: string; locale: DailyBriefingLocale }>

function momentValues(moment: EditionMoment): Readonly<Record<string, string>> {
  return {
    date: monthDay(moment.date),
    time: moment.time,
    language: moment.locale === 'en-US' ? 'English' : '中文'
  }
}

/** 版次日期写成读者一眼能认的形状（`11/06`）：ISO 串在通知里太长，也太像机器。 */
export function monthDay(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date)
  return match === null ? date : `${match[2]}/${match[3]}`
}

/**
 * 完成类：**只交那一期自己的语言**（契约 v2.56 的例外；平台按 `edition.locale` 挑那一份）。
 *
 * 正文 = 事实句 + 页头那句「今天开不开市」+ 空行 + 导读。后两段都是**有才拼**：普通日子没有
 * 开市句（`document.session` 缺席，不印空行），导读为空（或只有空白）也整段不拼——没有
 * 「暂无导读」这种占位。
 *
 * 开市句与海报、复制文本**同一条**：句子在 `briefingSessionLine` 里拼一次，文案只从那张表取。
 * 三个出口各拼一套，读者把图发出去和把文字发出去就会看到两种说法。
 */
/**
 * 「日报已生成」那条的标题：徽记（emoji ＋ 干支名/动物名）在最前，` · ` 之后才是既有标题句。
 *
 * 形状跟既有推送标题一致（emoji 最前、` · ` 连接、中文用干支名、英文只写动物名），
 * **值只有一处**：`analysisConclusionPushBadges.dailyBriefing`。这里不写 emoji、不写干支——
 * 另写一份就是两处真源，改一处另一处必错（用户 2026-12-03 定的口径）。
 * 失败类与时区无效那两类**不加**徽记：它们不是「日报已生成」。
 */
/**
 * 徽记标题行：徽记（emoji ＋ 干支/动物名）、分隔符、本期标题，三段拼成一行。
 *
 * 手动「发布频道」那条只带图 + 导读，手机上从头到尾看不到「哪一类」（用户 2026-12-04）——
 * 所以 caption 的开头要这一行。值与推送标题同源：只读 `analysisConclusionPushBadges.dailyBriefing`
 * 与文案表里的本期标题，不在这边写 emoji / 干支。
 */
export function briefingBadgeTitleLine(language: DailyBriefingLocale): string {
  const badge = analysisConclusionPushBadges.dailyBriefing
  const separator = analysisConclusionPushPolicy.renderedCopy[language].separator
  return `${badge.emoji} ${badge.zodiac[language]}${separator}${dailyBriefingText[language].title}`
}

function readyTitle(language: DailyBriefingLocale): string {
  const badge = analysisConclusionPushBadges.dailyBriefing
  // 连接符也取那一份（` · `）：徽记标题的形状只有一处定义，别在日报这边再写一个空格。
  const separator = analysisConclusionPushPolicy.renderedCopy[language].separator
  const base = sentence(language, notificationEventTitleKey(IDS.briefingReady))
  return `${badge.emoji} ${badge.zodiac[language]}${separator}${base}`
}

export function readyCopy(input: EditionMoment & Readonly<{ lede?: string; session?: DailyBriefingDocument['session'] }>): NotificationContentByLanguage {
  const values = momentValues(input)
  const lede = input.lede?.trim() ?? ''
  const sessionLine = input.session === undefined ? '' : briefingSessionLine(input.session, dailyBriefingText[input.locale].session)
  const body = [sentence(input.locale, notificationEventBodyKey(IDS.briefingReady), values), sessionLine, lede]
    .filter((part) => part !== '')
    .join('\n\n')
  const entry = {
    title: readyTitle(input.locale),
    body,
    reason: sentence(input.locale, notificationEventReasonKey(IDS.briefingReady))
  }
  return Object.freeze(input.locale === 'en-US' ? { 'en-US': entry } : { 'zh-CN': entry })
}

/** 失败类两种变体：不带 edition 的事件，两份语言都要齐（中心按读者语言挑，与今天一致）。 */
export function failureCopy(input: EditionMoment & Readonly<{ variant: 'not-generated' | 'editorial-missing' }>): NotificationContentByLanguage {
  const values = momentValues(input)
  const build = (language: DailyBriefingLocale) => ({
    title: sentence(language, notificationEventTitleKey(IDS.briefingFailed)),
    body: sentence(language, notificationEventVariantKey(IDS.briefingFailed, input.variant), values),
    reason: sentence(language, notificationEventReasonKey(IDS.briefingFailed))
  })
  return Object.freeze({ 'zh-CN': build('zh-CN'), 'en-US': build('en-US') })
}

/** 时区无效：同样两份都齐（它没有期次）。 */
export function timezoneCopy(): NotificationContentByLanguage {
  const build = (language: DailyBriefingLocale) => ({
    title: sentence(language, notificationEventTitleKey(IDS.timezoneInvalid)),
    body: sentence(language, notificationEventBodyKey(IDS.timezoneInvalid)),
    reason: sentence(language, notificationEventReasonKey(IDS.timezoneInvalid))
  })
  return Object.freeze({ 'zh-CN': build('zh-CN'), 'en-US': build('en-US') })
}

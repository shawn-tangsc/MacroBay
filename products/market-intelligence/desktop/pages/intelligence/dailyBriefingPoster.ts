import { briefingCompleteness, briefingEditionPeriod, type DailyBriefingDocument, type DailyBriefingEditionSummary } from '../../../contracts/dailyBriefing'
import { analysisPosterNonModuleBadges } from './analysisPosterBadges'
import { productText } from '../../shared/i18n/productText'
import { buildEditionCompletenessNote } from './dailyBriefingCompletenessNote'
import type { DailyBriefingText } from './dailyBriefingText'

/**
 * The exported image's inputs, kept out of the page.
 *
 * The image follows the edition it shows, not the interface: an English window may export a
 * Chinese edition, so its labels — and the completeness sentence — come from that edition's own
 * language. This is the only place that decides it; the poster component renders what it is given.
 */
/**
 * 海报页头那一行标题：**徽记 ＋ 本期标题**（用户 2026-12-04：手机上收到的是图，图头写「每日简报」
 * 就等于没有猪）。格式与推送标题同一套：emoji 最前、` · ` 连接、中文干支名、英文只动物名。
 *
 * **值不在这里写**：emoji 取渲染层那张受守卫约束的徽记表（`analysisPosterBadges`，与非模块档一起
 * 由用例钉住与服务侧同字），干支/动物名取 `productText…triggerOrigin.zodiac`（同一份也被守卫钉住）。
 * 在 `dailyBriefing.ts` 里再写一个 🐷／亥猪就是第二份真源。
 */
export function briefingPosterTitle(locale: 'zh-CN' | 'en-US', title: string): string {
  const emoji = analysisPosterNonModuleBadges.dailyBriefing.emoji
  const zodiac = productText[locale].pages.intelligence.portal.analysisWorkspace.triggerOrigin.zodiac.dailyBriefing
  return `${emoji} ${zodiac} · ${title}`
}

export function posterProps(input: Readonly<{
  document: DailyBriefingDocument | undefined
  editions: readonly DailyBriefingEditionSummary[]
  fallbackText: DailyBriefingText
}>): Readonly<{ text: DailyBriefingText; locale: DailyBriefingDocument['edition']['locale']; completenessNote?: string }> {
  const document = input.document
  if (!document) return Object.freeze({ text: input.fallbackText, locale: 'zh-CN' })
  const locale = document.edition.locale
  const text = productText[locale].pages.intelligence.portal.dashboard.dailyBriefing
  // 期号也参与匹配（`02` `A0.12` 之后一天可以多期）：只按日期找，会把同一天另一期/另一种语言的
  // 行当成这一版的完整性依据，导出的说明句就指错版了。
  const periodId = briefingEditionPeriod(document.edition).periodId
  const summary = input.editions.find((edition) =>
    edition.date === document.edition.date && edition.periodId === periodId && edition.locale === locale)
  const completenessNote = buildEditionCompletenessNote(
    briefingCompleteness({
      ...(summary?.expectedLocales ? { expectedLocales: summary.expectedLocales } : {}),
      publishedLocales: summary?.availableLocales ?? [locale],
      readingsAvailable: document.status.readingsAvailable,
      readingsTotal: 4
    }),
    text
  )
  return Object.freeze({ text, locale, ...(completenessNote ? { completenessNote } : {}) })
}

import { productText } from '../../shared/i18n/productText'

/**
 * 产品接线壳（W3 第⑥层 `macro-research`）：两语表本体已搬入
 * `capabilities/macro-research/ui/macro-indicator/macroIndicatorDrawerText.ts`，这里原样再导出；
 * `holidayMarkersCopy` 仍读产品 `productText` 的日历 holiday 键（产品文案键 S9 才删），留在产品侧，
 * 待 MacroIndicatorDrawer 搬包时由产品挂载位注入。
 */
export { macroIndicatorDrawerText, type MacroIndicatorDrawerText } from '@capabilities/macro-research/ui'

/**
 * 「休市标记已关闭」与「休市表这次读不到」那两句、各带一个 ⓘ 原委：**句子只有一个来源**——
 * 产品文案表的 `pages.intelligence.portal.calendar.holiday` 那几对键
 * （看板那张卡与当日列表的按天标记读同一批键，改一句不会只改一半）。
 *
 * 这里只做「取哪几个键」的映射，不放句子；渲染侧把它交给 `helpTrigger`。
 * 为什么要有这一层：`.tsx` 里出现 `*Note` 结尾的标识符会被正文门禁拦（说明句只许进 ⓘ），
 * 所以在 `.ts` 里取好、`.tsx` 只传值——与 `mappingRulesCopy.ts` 同一个做法。
 *
 * `unreadable` 是**视图级**那一句（整年表没拉到时月格一个词都不铺，改由它在标题行交代，
 * 判据 3 / 13）；它与按天标记里同一句话同源，不另写措辞。
 */
export function holidayMarkersCopy(locale: 'zh-CN' | 'en-US'): Readonly<{
  off: string; help: string; unreadable: string; unreadableHelp: string
}> {
  const { markersOff, markersOffNote, unreadable, note } =
    productText[locale].pages.intelligence.portal.calendar.holiday
  return { off: markersOff, help: markersOffNote, unreadable, unreadableHelp: note.unreadable }
}

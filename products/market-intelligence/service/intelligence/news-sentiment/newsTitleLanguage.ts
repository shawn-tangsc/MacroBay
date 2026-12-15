/**
 * 译文标题的**唯一**取用判据（日报与舆情三面共用，用户 2026-12-07 界面设计签字要求）。
 *
 * 只有「译文存在、语言等于本期语言、且不等于原文本身」才用译文；否则回落原文。
 * 日报原来自己写了一份；现在两边都 import 这一份，不许再写第二份。
 */
export function usableTranslatedTitle(
  item: Readonly<{ displayTitle?: string; titleLocale?: string; title: string }>,
  locale: string
): string | undefined {
  return item.displayTitle && item.titleLocale === locale && item.displayTitle !== item.title
    ? item.displayTitle
    : undefined
}

/**
 * 长标题的数据侧兜底（用户 2026-12-07 选数据侧）：译文超过原题 2 倍，或超过 90 字，
 * 视为没有译文——回落原文，不把一个抽风的标题推上屏（展示层不靠截断让读者以为标题就那样）。
 */
export function isUsableChineseTitle(originalTitle: string, titleZh: string): boolean {
  const limit = Math.max(1, originalTitle.trim().length) * 2
  return titleZh.length <= 90 && titleZh.length <= limit
}

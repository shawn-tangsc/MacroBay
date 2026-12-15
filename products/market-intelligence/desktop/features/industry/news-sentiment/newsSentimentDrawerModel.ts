import type { NewsSentimentView } from '../../../../service/intelligence/news-sentiment/newsSentimentQuery'

export type DrawerSourceOption = { value: string; label: string }

/**
 * 抽屉顶部来源筛选的选项：先是「全部」，再是当前窗口里出现过的来源。
 *
 * 两个来源都要读：配置里可用的来源在当天一条新闻都没有时也该能选，
 * 而只有行里才有的来源（配置删了、记录还在）不该从选项里消失。
 */
export function drawerSourceOptions(
  view: NewsSentimentView | undefined,
  allLabel: string
): DrawerSourceOption[] {
  const seen = new Map<string, string>()
  for (const source of view?.availableSources ?? []) seen.set(source.sourceId, source.sourceName)
  for (const row of view?.items ?? []) if (!seen.has(row.sourceId)) seen.set(row.sourceId, row.sourceName)
  return [{ value: 'all', label: allLabel }, ...[...seen].map(([value, label]) => ({ value, label }))]
}

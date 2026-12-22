import type { NewsMaterialStoredRow } from '../store/newsMaterialStore'

/**
 * 判读素材读口：只取 `news_material` 里 `source='interpretation'` 的
 * `interpretation_fact` / `market` 两字段，**按 `row.at` 取最新**（`listByItem` 只按
 * `field, ordinal` 排序，不能拿数组末项当最新）；空行/失败行缺席。
 */
export type NewsInterpretationMaterial = Readonly<{
  interpretationFact?: string
  market?: string
}>

export type NewsInterpretationMaterialStoreRead = Readonly<{
  listByItem: (itemId: string) => readonly NewsMaterialStoredRow[]
}>

function latestText(rows: readonly NewsMaterialStoredRow[], field: string): string | undefined {
  let latestAt: string | undefined
  let latestValue: string | undefined
  for (const row of rows) {
    if (row.source !== 'interpretation' || row.field !== field) continue
    const value = row.textValue
    if (value === undefined || value.trim() === '') continue
    if (latestAt === undefined || row.at > latestAt) {
      latestAt = row.at
      latestValue = value
    }
  }
  return latestValue
}

export function readNewsInterpretationMaterial(
  store: NewsInterpretationMaterialStoreRead | undefined,
  itemId: string
): NewsInterpretationMaterial {
  if (store === undefined) return {}
  const rows = store.listByItem(itemId)
  const interpretationFact = latestText(rows, 'interpretation_fact')
  const market = latestText(rows, 'market')
  return {
    ...(interpretationFact === undefined ? {} : { interpretationFact }),
    ...(market === undefined ? {} : { market })
  }
}

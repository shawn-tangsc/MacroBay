import type {
  NewsMaterialInput,
  NewsSentimentInput,
  NewsSentimentItemInput,
  ReadHandlerDeps
} from './readHandlerContracts'
import type { NewsMaterials } from '../store/newsMaterialStore'

export async function handleQueryNewsSentiment(
  input: unknown,
  deps: ReadHandlerDeps
): Promise<unknown> {
  const parsed = (input ?? {}) as NewsSentimentInput
  const query = deps.intelligenceModule.newsSentiment.query
  if (!query) {
    return {
      state: 'unavailable',
      asOf: parsed.asOf,
      window: parsed.window,
      items: [],
      caveats: ['news-sentiment-unavailable']
    }
  }
  return query.query(parsed as never)
}

export async function handleGetNewsSentimentItem(
  input: unknown,
  deps: ReadHandlerDeps
): Promise<unknown> {
  const { itemId, asOf } = (input ?? {}) as NewsSentimentItemInput
  const query = deps.intelligenceModule.newsSentiment.query
  if (!query) return { state: 'unavailable', itemId }
  const item = await query.getItem({ itemId, asOf })
  return item ? { state: 'available', item } : { state: 'unavailable', itemId }
}

/** 只搬字段，不解释：单值进 text、多值进 lists、数字布尔各归位（见 store/newsMaterialStore）。 */
const textOf = (materials: NewsMaterials, field: string): string | undefined => {
  const value = materials.text[field]
  return value === undefined || value.trim() === '' ? undefined : value
}
const listOf = (materials: NewsMaterials, field: string): readonly string[] | undefined => {
  const value = materials.lists[field]
  return value === undefined || value.length === 0 ? undefined : value
}

/**
 * 新闻判读素材（2026-12-13 用户）：巳蛇要能直接问申猴要某条新闻的结论。
 *
 * 只读、只搬字段：`readNewsMaterialsOf`（舆情·清理落的那张表）现取现用，不新写 SQL、不缓存 store。
 * 找不到就是 `state=unavailable` + `message=没有这条素材`——**不返回空对象、不回落别的新闻、不猜**。
 * 返回里不带 runId / eventGroupId / storyKey / 版本号。
 */
/** 没注入读口时的兜底：懒加载数据目录与读函数（不把 node:sqlite 拉进静态依赖链）。 */
let fallbackReader: ((itemId: string) => NewsMaterials | undefined) | undefined
async function defaultNewsMaterials(): Promise<((itemId: string) => NewsMaterials | undefined) | undefined> {
  if (fallbackReader !== undefined) return fallbackReader
  try {
    const [{ createNewsMaterialReadAccess }, { getIntelligenceProductDataDir }] = await Promise.all([
      import('../store/newsMaterialReadAccess'),
      import('../intelligenceModule')
    ])
    fallbackReader = createNewsMaterialReadAccess({ dataDir: getIntelligenceProductDataDir })
    return fallbackReader
  } catch {
    return undefined
  }
}

export async function handleGetNewsMaterial(
  input: unknown,
  deps: ReadHandlerDeps
): Promise<unknown> {
  const { itemId } = (input ?? {}) as NewsMaterialInput
  const id = typeof itemId === 'string' ? itemId.trim() : ''
  if (id === '') return { state: 'unavailable', message: '没有这条素材' }
  const reader = deps.newsMaterials ?? (await defaultNewsMaterials())
  const materials = reader?.(id)
  if (materials === undefined) return { state: 'unavailable', itemId: id, message: '没有这条素材' }
  const readings = {
    ...(textOf(materials, 'reading_verdict') === undefined ? {} : { verdict: textOf(materials, 'reading_verdict') }),
    ...(materials.booleans.reading_contradiction === undefined ? {} : { contradiction: materials.booleans.reading_contradiction })
  }
  const material = {
    ...(textOf(materials, 'event_kind') === undefined ? {} : { eventKind: textOf(materials, 'event_kind') }),
    ...(listOf(materials, 'entity') === undefined ? {} : { entities: listOf(materials, 'entity') }),
    ...(materials.numbers.magnitude === undefined ? {} : { magnitude: materials.numbers.magnitude }),
    ...(materials.booleans.systemic === undefined ? {} : { systemic: materials.booleans.systemic }),
    ...(materials.sensitivity === undefined ? {} : { sensitivity: materials.sensitivity }),
    ...(textOf(materials, 'audience') === undefined ? {} : { audience: textOf(materials, 'audience') }),
    ...(materials.booleans.deep_read === undefined ? {} : { worthDeepRead: materials.booleans.deep_read }),
    ...(textOf(materials, 'deep_read_reason') === undefined ? {} : { deepReadReason: textOf(materials, 'deep_read_reason') }),
    ...(textOf(materials, 'interpretation_fact') === undefined ? {} : { interpretation: textOf(materials, 'interpretation_fact') }),
    ...(listOf(materials, 'market') === undefined ? {} : { markets: listOf(materials, 'market') }),
    ...(textOf(materials, 'transmission') === undefined ? {} : { transmission: textOf(materials, 'transmission') }),
    ...(Object.keys(readings).length === 0 ? {} : { readings }),
    ...(textOf(materials, 'invalidation') === undefined ? {} : { invalidation: textOf(materials, 'invalidation') }),
    ...(textOf(materials, 'economic_impact') === undefined ? {} : { economicImpact: textOf(materials, 'economic_impact') }),
    ...(materials.booleans.deep_review_transfer === undefined ? {} : { transferToDeepReview: materials.booleans.deep_review_transfer }),
    ...(textOf(materials, 'deep_review_reason') === undefined ? {} : { transferReason: textOf(materials, 'deep_review_reason') })
  }
  return {
    state: 'available',
    itemId: id,
    ...(materials.judgedAt === undefined ? {} : { judgedAt: materials.judgedAt }),
    material,
    ...(materials.failed.length === 0 ? {} : { failedFields: materials.failed })
  }
}

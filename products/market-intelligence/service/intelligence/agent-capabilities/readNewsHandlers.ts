import type {
  NewsMaterialInput,
  NewsSentimentInput,
  NewsSentimentItemInput,
  ReadHandlerDeps
} from './readHandlerContracts'
import type { NewsMaterialReadResult } from '../store/newsMaterialReadAccess'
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
 * 两种取法（二选一，2026-12-13 用户与 Chief 定）：
 * - `itemId`：直接按条目取；
 * - `title` + `publishedAt`：标题（原题或中文译文）**完全相等**、发布时间在 ±60 秒内定位同一条。
 *   找不到就明确回「找不到这条素材」，**不随便挑一条、不回落到「最近一条」**。
 *
 * 三种结局分开说：取到了 / 没有这条素材 / 读不到素材库（旧实现把后两种印成同一句，已改）。
 * 返回里不带 runId / eventGroupId / storyKey / 版本号。
 */
/** 没注入读口时的兜底：懒加载数据目录与读函数（不把 node:sqlite 拉进静态依赖链）。 */
let fallbackReader: ((itemId: string) => NewsMaterialReadResult) | undefined
async function defaultNewsMaterials(): Promise<((itemId: string) => NewsMaterialReadResult) | undefined> {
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

/** 按标题+发布时间定位条目；定位不到与新闻库读不到分开交（不许把读不到写成找不到）。 */
function resolveItemIdByTitle(
  deps: ReadHandlerDeps,
  input: { title: string; publishedAt: string }
): { itemId?: string; reason?: string } {
  const store = deps.intelligenceModule.newsSentiment.store
  if (store === undefined) return { reason: '新闻库未接线' }
  try {
    const itemId = store.findItemIdByTitle(input)
    return itemId === undefined ? {} : { itemId }
  } catch (error) {
    return { reason: error instanceof Error ? error.message : String(error) }
  }
}

export async function handleGetNewsMaterial(
  input: unknown,
  deps: ReadHandlerDeps
): Promise<unknown> {
  const { itemId, title, publishedAt } = (input ?? {}) as NewsMaterialInput
  let resolvedId = typeof itemId === 'string' ? itemId.trim() : ''
  if (resolvedId === '') {
    const titleText = typeof title === 'string' ? title.trim() : ''
    const publishedText = typeof publishedAt === 'string' ? publishedAt.trim() : ''
    if (titleText === '' || publishedText === '') {
      return { state: 'unavailable', reason: 'input-required', message: '请给出 itemId，或标题加发布时间' }
    }
    const resolved = resolveItemIdByTitle(deps, { title: titleText, publishedAt: publishedText })
    if (resolved.itemId === undefined) {
      if (resolved.reason !== undefined) {
        return { state: 'unavailable', reason: 'news-store-unreadable', message: `读不到新闻库：${resolved.reason}` }
      }
      return { state: 'unavailable', reason: 'item-not-found', message: '找不到这条素材' }
    }
    resolvedId = resolved.itemId
  }
  const reader = deps.newsMaterials ?? (await defaultNewsMaterials())
  if (reader === undefined) {
    return { state: 'unavailable', itemId: resolvedId, reason: 'material-unreadable', message: '读不到素材库：读口未接线' }
  }
  const read = reader(resolvedId)
  if (read.kind === 'unreadable') {
    return { state: 'unavailable', itemId: resolvedId, reason: 'material-unreadable', message: `读不到素材库：${read.reason}` }
  }
  if (read.kind === 'empty') {
    return { state: 'unavailable', itemId: resolvedId, reason: 'material-not-found', message: '没有这条素材' }
  }
  const materials = read.materials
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
    itemId: resolvedId,
    ...(materials.judgedAt === undefined ? {} : { judgedAt: materials.judgedAt }),
    material,
    ...(materials.failed.length === 0 ? {} : { failedFields: materials.failed })
  }
}

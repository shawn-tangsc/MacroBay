/**
 * 一次性窗口（主进程在一张图上渲染某个页面，第一个是日报海报）的入口解析。
 *
 * URL 约定 `?window=poster&product=<productId>&entry=<id>`：`product` 只作为产品上下文，
 * 不参与能力入口的查找键；`entry` 是入口的全局 id（能力入口形如 `briefing.briefing-poster`，
 * 旧的 product 入口形如 `briefing-poster`，由 `product` 拼成 `product.entry` 回落查找）。
 *
 * 这里只做纯选择，不碰 DOM/React；失败标记的写入留在 `main.tsx`。
 */

export type PosterWindowRequest = Readonly<{ product: string; entry: string }>

export type PosterEntryLoaders = Readonly<Record<string, () => Promise<unknown>>>

export type LegacyProductWindowEntry = Readonly<{ id: string; load: () => Promise<unknown> }>

export type PosterEntryResolution =
  | Readonly<{ kind: 'capability'; load: () => Promise<unknown> }>
  | Readonly<{ kind: 'product-default'; load: () => Promise<unknown> }>
  | Readonly<{ kind: 'not-found' }>

export function posterWindowRequest(params: URLSearchParams): PosterWindowRequest | null {
  if (params.get('window') !== 'poster') return null
  const product = params.get('product') ?? ''
  const entry = params.get('entry') ?? ''
  if (product === '' || entry === '') return null
  return { product, entry }
}

/**
 * 优先按 `entry` 全局 id 查能力窗口入口表（S1 过渡兼容：查不到再回落旧的产品入口表）。
 * 能力入口的 loader 直接解析成组件；产品入口的 loader 解析成模块，取默认导出。
 */
export function resolvePosterEntry(
  request: PosterWindowRequest,
  capabilityLoaders: PosterEntryLoaders,
  productEntries: readonly LegacyProductWindowEntry[]
): PosterEntryResolution {
  const capabilityLoader = capabilityLoaders[request.entry]
  if (capabilityLoader !== undefined) return { kind: 'capability', load: capabilityLoader }
  const legacyId = `${request.product}.${request.entry}`
  const legacyEntry = productEntries.find((entry) => entry.id === legacyId)
  if (legacyEntry !== undefined) return { kind: 'product-default', load: legacyEntry.load }
  return { kind: 'not-found' }
}

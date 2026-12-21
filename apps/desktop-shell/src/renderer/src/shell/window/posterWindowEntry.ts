/**
 * 一次性窗口（主进程在一张图上渲染某个页面，第一个是日报海报）的入口解析。
 *
 * URL 约定 `?window=poster&product=<productId>&entry=<id>`：`product` 只作为产品上下文，
 * 不参与查找键；`entry` 是入口的全局 id（形如 `briefing.briefing-poster`），只查能力窗口
 * 入口表。产品级的 `windowEntries` 支持已删除，不存在按 `product.entry` 回落的旧入口。
 *
 * 这里只做纯选择，不碰 DOM/React；失败标记的写入留在 `main.tsx`。
 */

export type PosterWindowRequest = Readonly<{ product: string; entry: string }>

export type PosterEntryLoaders = Readonly<Record<string, () => Promise<unknown>>>

export function posterWindowRequest(params: URLSearchParams): PosterWindowRequest | null {
  if (params.get('window') !== 'poster') return null
  const product = params.get('product') ?? ''
  const entry = params.get('entry') ?? ''
  if (product === '' || entry === '') return null
  return { product, entry }
}

/**
 * 按 `entry` 全局 id 查能力窗口入口表；loader 直接解析成组件。查不到返回 undefined，
 * 由 `main.tsx` 写 `entry-not-found` 失败标记。
 */
export function resolvePosterEntry(
  request: PosterWindowRequest,
  capabilityLoaders: PosterEntryLoaders
): (() => Promise<unknown>) | undefined {
  return capabilityLoaders[request.entry]
}

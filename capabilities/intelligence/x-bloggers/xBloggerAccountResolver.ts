/**
 * X 用户名 → X 数字账号 ID + 显示名（仅用户在设置里添加/修改用户名时按需调用）。
 *
 * 复用主进程既有 `fetchText`（平台网络/代理、x-bloggers 无凭据），不新增外部服务或凭据；
 * 每个账号最多 2 个请求：先 `/profile/<handle>/media?count=20`，无 author.id 再
 * `/profile/<handle>/articles?count=1`。明确 404 / User not found → not-found；网络/超时/429/5xx/
 * 响应坏/有响应但没有 author → unavailable（可重试）。失败不写文件、不返回手填 ID。
 */
import { normalizeXBloggerHandle, XBloggerWhitelistError, type XBloggerAccountResolveResult, type XBloggerWhitelistAccount } from '../contracts/xBloggerWhitelist'
import { readApiPayload, readId, trimString } from '../x-articles/xArticlesText'

export type XBloggerAccountResolverDeps = Readonly<{
  fetchText: (url: string, sourceId: string) => Promise<string>
  /** 当前 x-bloggers 源配置里的 apiBaseUrl（集成 URL，不在新代码硬编码域名）。 */
  apiBaseUrl: () => string | undefined
}>

function authorOf(bodyText: string): Record<string, unknown> | undefined {
  const payload = readApiPayload(bodyText, 'X blogger profile')
  const results = payload.results
  if (!Array.isArray(results)) return undefined
  for (const row of results) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) continue
    const author = (row as Record<string, unknown>).author
    if (author !== null && typeof author === 'object' && !Array.isArray(author)) return author as Record<string, unknown>
  }
  return undefined
}

function isExplicitNotFound(message: string): boolean {
  return /HTTP 404\b/i.test(message) || /carried code 404\b/i.test(message) || /user not found/i.test(message)
}

export function createXBloggerAccountResolver(
  deps: XBloggerAccountResolverDeps
): (handleInput: string) => Promise<XBloggerAccountResolveResult> {
  return async (handleInput) => {
    const handle = normalizeXBloggerHandle(handleInput)
    if (handle === undefined) throw new XBloggerWhitelistError('invalid-handle')
    const base = deps.apiBaseUrl()
    if (base === undefined) return Object.freeze({ state: 'unavailable', code: 'api-base-url-unavailable' })
    const root = base.replace(/\/+$/u, '')
    const urls = [
      `${root}/profile/${encodeURIComponent(handle)}/media?count=20`,
      `${root}/profile/${encodeURIComponent(handle)}/articles?count=1`
    ]
    let notFound = 0
    let mismatch = false
    let lastCode: string | undefined
    for (const url of urls) {
      try {
        const body = await deps.fetchText(url, 'x-bloggers')
        const author = authorOf(body)
        if (author === undefined) {
          lastCode = 'no-author'
          continue
        }
        const restId = readId(author.id)
        const screenName = trimString(author.screen_name)
        if (restId === undefined || screenName === undefined) {
          lastCode = 'no-author'
          continue
        }
        if (screenName.toLowerCase() !== handle.toLowerCase()) {
          // API 返回的 canonical handle 指向另一个账号：拒绝、不猜。
          mismatch = true
          continue
        }
        const name = trimString(author.name)
        const label = name === undefined ? undefined : name.slice(0, 80)
        const account: XBloggerWhitelistAccount = Object.freeze({
          restId,
          handle: screenName,
          ...(label === undefined || label.length === 0 ? {} : { label }),
          tier: 'kol' as const
        })
        return Object.freeze({ state: 'ok', account })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (isExplicitNotFound(message)) {
          notFound += 1
          continue
        }
        lastCode = message.slice(0, 120)
      }
    }
    if (mismatch) return Object.freeze({ state: 'not-found', code: 'handle-mismatch' })
    if (notFound === urls.length) return Object.freeze({ state: 'not-found', code: 'not-found' })
    return Object.freeze({ state: 'unavailable', ...(lastCode === undefined ? {} : { code: lastCode }) })
  }
}

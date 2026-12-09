/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 「握手拿会话票据 + 一个 `/api/bot` 的 POST」——启动补缺、应用清单、逐行重置三条路共用这一份。
 *
 * 为什么必须共用：各握一次会把 cookie 罐在同一秒里叠两遍，431（请求头过大）就是这么攒出来的
 * （真机 2026-12-07 白屏的根因）。握手返回的失败也在这里分成两类，调用方据此决定「停手」还是「重试」。
 */

export type DshBotPost = (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>

export type DshBotPoster =
  | { ok: true; post: DshBotPost }
  | { ok: false; kind: 'auth-rejected' | 'route-unreachable'; detail: string }

/**
 * 握手用 **GET 并跟随重定向**：Electron 的 net.fetch 在 `redirect: 'manual'` 下会取消重定向
 * （真机日志 `Redirect was cancelled`），303 + Set-Cookie 根本收不到，后续 POST 永远 401。
 */
export async function createDshBotPost(input: { url: string; fetchImpl: typeof fetch }): Promise<DshBotPoster> {
  let base: string
  try {
    base = new URL(input.url).origin
    const handshake = await input.fetchImpl(input.url, { method: 'GET' })
    if (!handshake.ok) {
      return { ok: false, kind: 'auth-rejected', detail: `handshake ${handshake.status}` }
    }
  } catch (error) {
    return { ok: false, kind: 'route-unreachable', detail: error instanceof Error ? error.message : String(error) }
  }
  return {
    ok: true,
    post: async (endpoint, payload) => {
      try {
        return await input.fetchImpl(`${base}/api/bot`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ endpoint, payload })
        })
      } catch {
        return null
      }
    }
  }
}

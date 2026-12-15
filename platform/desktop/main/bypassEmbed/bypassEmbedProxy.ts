/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 把观潮当前的代理设置传给旁路子进程（2026-12-04 真机：`web_search` 通、`web_fetch` 全失败——
 * 它自己在裸连，墙外站点连不上）。
 *
 * 语义抄的是**它自己的代理策略包** `@deepseek-ai/dsh-http-proxy`（不 import 它的代码，只照规则做）：
 *  - 它认的变量是 `http_proxy/HTTP_PROXY`、`https_proxy/HTTPS_PROXY`、`no_proxy/NO_PROXY`，
 *    **大小写两套必须一起写/一起清**（undici 读小写优先，别的库只认大写）；
 *  - `ALL_PROXY` 它只在解析时当兜底、不回写——但我们仍然写一份，因为 curl/git 那类子进程只认它；
 *  - **NO_PROXY 必须含回环**（localhost / 127.0.0.1 / ::1 / [::1]）：旁路页面自己就连着
 *    127.0.0.1，代理一旦把回环也接走，界面当场打不开；
 *  - 「不走代理」这一档要**清掉**这些变量，不能只是「不设置」——父进程环境里可能残留。
 *
 * 决策来源只有一处：`platform/network/activeProxyState.resolveActiveProxy`（它问 Chromium 要答案，
 * `system` / `custom` / `none` 三档都已经反映在 session 上）。本文件不另写一份解析。
 */

/** 这些名字一律「整套写、整套清」。 */
export const PROXY_ENV_NAMES = Object.freeze([
  'http_proxy',
  'HTTP_PROXY',
  'https_proxy',
  'HTTPS_PROXY',
  'all_proxy',
  'ALL_PROXY',
  'no_proxy',
  'NO_PROXY'
])

/** 回环永远直连：它自己的代理策略包也把这一组写死（`::1` 与 `[::1]` 都要，undici 的匹配器区别对待）。 */
export const LOOPBACK_NO_PROXY = Object.freeze(['localhost', '127.0.0.1', '::1', '[::1]'])

export type BypassProxyDecision = { kind: 'direct' } | { kind: 'proxy'; url: string }

/** `no_proxy` 的值：回环 + 用户在设置里写的绕过规则（去空、去重、保持顺序）。 */
export function mergeNoProxy(bypassRules: string): string {
  const parts = [
    ...LOOPBACK_NO_PROXY,
    ...bypassRules
      .split(/[,\s]+/)
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0)
  ]
  const seen = new Set<string>()
  const unique: string[] = []
  for (const part of parts) {
    const key = part.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(part)
  }
  return unique.join(',')
}

/**
 * 返回**要设置**的代理变量；`direct` 返回空对象，调用方必须先把 `PROXY_ENV_NAMES` 全部删掉
 * （`applyProxyEnvironment` 做的就是这件事）。
 */
export function proxyEnvironment(input: {
  decision: BypassProxyDecision
  bypassRules: string
}): Readonly<Record<string, string>> {
  if (input.decision.kind === 'direct') return {}
  const url = input.decision.url
  const noProxy = mergeNoProxy(input.bypassRules)
  return {
    http_proxy: url,
    HTTP_PROXY: url,
    https_proxy: url,
    HTTPS_PROXY: url,
    all_proxy: url,
    ALL_PROXY: url,
    no_proxy: noProxy,
    NO_PROXY: noProxy
  }
}

/** 就地改环境：先清掉全部代理变量，再按决策写。返回同一个对象便于断言。 */
export function applyProxyEnvironment<T extends Record<string, string | undefined>>(
  env: T,
  input: { decision: BypassProxyDecision; bypassRules: string }
): T {
  for (const name of PROXY_ENV_NAMES) delete env[name]
  Object.assign(env, proxyEnvironment(input))
  return env
}

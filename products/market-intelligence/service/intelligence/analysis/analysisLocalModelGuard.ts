import { providerCategoryOf } from '@platform/ai/providers/providerPresets'

/**
 * 分析/解读**不许**跑在本地或内网模型上（用户 2026-12-08：解读走云端申猴，本机那台只负责评分与翻译）。
 *
 * 为什么要有这条硬判据，而不是靠「读者别选错」：
 * - 本机模型上下文只有 46k，一次解读要读整份快照（十几万字），塞不进去；
 * - 本机跑的时候整台机器被占住，评分与翻译也跟着停——两条链路互相踩；
 * - 最要紧的：这是**产品承诺**（解读在云端），承诺不能只写在群里。
 *
 * 判据有两条腿，缺一条就会漏：
 * 1. **供应商是不是本地那一档**：分类来自预设数据（`providerCategoryOf`），ollama / lmstudio /
 *    ovms / gpustack 这些都在 `local` 组里，不另抄一份 id 清单；
 * 2. **地址主机是不是本机或内网**：自定义供应商可以叫任何名字，把 `http://192.168.0.182:8090/v1`
 *    起名成 `my-cloud` 也照样是内网。只看 id 会漏掉这一整类。
 *
 * 只作用于**分析/解读**。评分与翻译用本地模型是允许的，那边不调这个函数。
 */
export const analysisLocalModelRejectionCode = 'analysis-local-model-not-allowed' as const

/** 从 baseUrl 里取主机名；取不出来（空串、相对路径、非法 URL）返回 undefined。 */
export function hostOfBaseUrl(baseUrl: string | undefined): string | undefined {
  const trimmed = baseUrl?.trim() ?? ''
  if (trimmed.length === 0) return undefined
  try {
    // 没有协议头时按 http 补一次：读者手填的地址常常是 `192.168.0.182:8090/v1`。
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) ? trimmed : `http://${trimmed}`)
    const host = url.hostname.trim().toLowerCase()
    return host.length === 0 ? undefined : host
  } catch {
    return undefined
  }
}

/**
 * 主机是不是「本机或内网」：回环、全零、私有网段、`.local`（mDNS）。
 *
 * 172 段只认 16–31：172.0–15 与 172.32+ 是公网，一刀切成内网会把好供应商也挡了。
 */
export function isLocalOrPrivateHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/gu, '')
  if (normalized.length === 0) return false
  if (normalized === 'localhost' || normalized === '::1' || normalized === '0.0.0.0') return true
  if (normalized.endsWith('.local') || normalized.endsWith('.localhost')) return true
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(normalized)
  if (match === null) return false
  const [a, b] = [Number(match[1]), Number(match[2])]
  if (a === 127 || a === 10 || a === 0) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  return false
}

/**
 * 这次分析要用的模型允许吗：允许返回 `undefined`，不允许返回具名码。
 *
 * `baseUrl` 只在调用方能拿到供应商记录时给得出；给不出就只按供应商分类判——那是当前产品侧的
 * 实际能力，不假装按地址也判过了。
 */
export function analysisModelRejectionOf(
  input: Readonly<{ providerId: string; baseUrl?: string }>
): string | undefined {
  const providerId = input.providerId.trim()
  if (providerId.length === 0) return undefined
  if (providerCategoryOf(providerId) === 'local') return analysisLocalModelRejectionCode
  const host = hostOfBaseUrl(input.baseUrl)
  if (host !== undefined && isLocalOrPrivateHost(host)) return analysisLocalModelRejectionCode
  return undefined
}

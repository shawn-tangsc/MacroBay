import type { MarketCandlesStore } from './marketCandlesStore'
import { providerOf } from './marketCandlesProviderPolicy'

/**
 * provider 级限流：**分钟窗口 + 日额度**，日额度必须持久化。
 *
 * 为什么日额度要落库：进程一天重启三次，纯内存计数就等于把 800 次/天放大成 2400 次，
 * 而免费档是按账号算的。分钟窗口留在内存即可——它是「别突发」，重启丢一秒无伤大雅。
 *
 * 超限**不排队**：直接回 `provider-rate-limited` 与下次可用的时刻，让调用方决定是等还是报缺口。
 */
export type RateLimitVerdict =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; code: 'provider-rate-limited'; reason: 'per-minute' | 'per-day'; retryAtMs: number }>

const minuteKey = (providerId: string, nowMs: number): string => `rate:${providerId}:minute:${Math.floor(nowMs / 60_000)}`
const dayKey = (providerId: string, nowMs: number): string => `rate:${providerId}:day:${new Date(nowMs).toISOString().slice(0, 10)}`

export function createMarketCandlesRateLimiter(input: Readonly<{
  store: Pick<MarketCandlesStore, 'meta' | 'setMeta'>
  now: () => number
}>) {
  const { store, now } = input

  function used(key: string): number {
    const raw = store.meta(key)
    const value = raw === undefined ? 0 : Number(raw)
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0
  }

  function bump(key: string, next: number): void { store.setMeta(key, String(next)) }

  /** 只查不扣：给「先校验、后发请求」的调用方用。 */
  function peek(providerId: string): RateLimitVerdict {
    const provider = providerOf(providerId)
    if (provider === undefined) return { ok: false, code: 'provider-rate-limited', reason: 'per-day', retryAtMs: now() }
    const nowMs = now()
    if (used(dayKey(providerId, nowMs)) >= provider.limits.perDay) {
      const nextDay = new Date(nowMs)
      nextDay.setUTCHours(24, 0, 0, 0)
      return { ok: false, code: 'provider-rate-limited', reason: 'per-day', retryAtMs: nextDay.getTime() }
    }
    if (used(minuteKey(providerId, nowMs)) >= provider.limits.perMinute) {
      return { ok: false, code: 'provider-rate-limited', reason: 'per-minute', retryAtMs: (Math.floor(nowMs / 60_000) + 1) * 60_000 }
    }
    return { ok: true }
  }

  /** 查并扣一次。真的发请求之前调它——「先查后扣」中间会有窗口被并发挤穿。 */
  function take(providerId: string): RateLimitVerdict {
    const verdict = peek(providerId)
    if (!verdict.ok) return verdict
    const nowMs = now()
    bump(minuteKey(providerId, nowMs), used(minuteKey(providerId, nowMs)) + 1)
    bump(dayKey(providerId, nowMs), used(dayKey(providerId, nowMs)) + 1)
    return { ok: true }
  }

  return { peek, take }
}

export type MarketCandlesRateLimiter = ReturnType<typeof createMarketCandlesRateLimiter>

/**
 * 三项按需读的**请求预算**保护（2026-12-07）。
 *
 * 一轮最大是 `ratios 3 + footprint 2 + map 1 = 6` 次，而源的限频是 10 次/60 秒；
 * 面板在切资产（BTC↔ETH）时会重新读——切两次就是 8 次，第三次开始必定 429。
 * 所以按「同一次读数」合并：同一资产、同一个小时桶、60 秒内只发一次，在途也合并。
 *
 * 一小时一根的数据在 60 秒内不会变：这个窗口只吃掉重复挂载与来回切换，不会藏新数据。
 */
export type FuturesCrowdingCacheEntry = Readonly<{ at: number; value: Promise<unknown> }>

export function createFuturesCrowdingRequestCache(input: Readonly<{
  /** 缓存有效时长：默认 60 秒，与源的限频窗口同一个数。 */
  ttlMs?: number
  now?: () => number
}> = {}) {
  const ttlMs = input.ttlMs ?? 60_000
  const now = input.now ?? Date.now
  const entries = new Map<string, FuturesCrowdingCacheEntry>()

  return {
    /**
     * 按调用点定类型：缓存里只有「同一个键」的语义（键已带方法名），
     * 所以同一个实例可以既放多空比也放足迹图，调用方拿回自己那个形状。
     */
    read<T>(key: string, load: () => Promise<T>): Promise<T> {
      const existing = entries.get(key)
      const at = now()
      // 在途的也复用：同一个 key 短时间内挂载两次，不该变成两次请求。
      if (existing !== undefined && at - existing.at < ttlMs) return existing.value as Promise<T>
      const value = load()
      entries.set(key, { at, value })
      // 失败也留 60 秒：这就是**退避**（2026-12-07 真机：429 之后每次挂载再请求一次，
       // 越撞越坏，额度全被界面吃掉，采集反而跑不成）。窗口外才真的重发。
      value.catch(() => undefined)
      return value
    },
    /** 测试与「重试」用：清掉某个 key（不传就全清）。 */
    clear(key?: string): void {
      if (key === undefined) entries.clear()
      else entries.delete(key)
    }
  }
}

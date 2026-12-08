/**
 * 「账本行写了、但那次运行没跑成 → 当天补跑一次」的判据（用户 2026-12-08）。
 *
 * 真实案例（2026-12-08）：00:19 稳定币数据日 12-07 到货，账本行写好（`queued`，指向
 * `mi-ar-8cb4ea4e…`）；00:20 用户重启应用，那条运行变成 `failed` +
 * `analysis-run-interrupted`。之后每 15 分钟的扫描都看到「这个数据日账本里已有行」，一律判
 * 重复——**一整天一条分析都没有**。
 *
 * 一句话：**账本行只认「写过了」，不认「写过了但没跑成」**。这条 policy 补的就是后半句。
 *
 * 三条边界：
 * 1. **只补「没跑成」**：运行成功过就永远不补——那会变成「想再跑一次」的口子。
 * 2. **每个数据日最多补一次**：补跑那行也失败时不再补，第 :retry1 键存在即止。一次中断不该
 *    变成无限重试（每 15 分钟一条失败记录，额度也会被吃掉）。
 * 3. **判据读库里的运行状态**，不读进程内缓存：重启后要能补——这正是这条规则存在的场景。
 */

export type SignalRunRetryPolicy = Readonly<{
  version: string
  /** 补跑行的去重键后缀：基底键 + 它。与数据修订的 `:rev1` 同一个思路。 */
  retryKeySuffix: string
  /** 每个数据日最多补几次。 */
  maximumRetriesPerDay: number
  /** 只有这些运行状态算「没跑成」；`running` / `queued` 不算（还在跑，补跑就是并发）。 */
  retryableRunStatuses: readonly string[]
}>

export const signalRunRetryPolicy: SignalRunRetryPolicy = Object.freeze({
  version: 'signalRunRetryPolicy.v1',
  retryKeySuffix: ':retry1',
  maximumRetriesPerDay: 1,
  // 只认 failed：`cancelled` / `superseded` 是读者或新的一次运行主动取代，不是「没跑成」。
  retryableRunStatuses: Object.freeze(['failed'])
})

/**
 * 这一次运行算不算「没跑成、值得补一次」。
 *
 * 失败码不参与判断：超时、被中断、模型报错、输出不合格都是「读者没拿到结论」，
 * 对读者的结果一样。要不要补只看**次数**（每个数据日一次），不看失败原因。
 */
export function isRetryableRun(
  run: Readonly<{ status: string }> | undefined
): boolean {
  if (run === undefined) return false
  return signalRunRetryPolicy.retryableRunStatuses.includes(run.status)
}

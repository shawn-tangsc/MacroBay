import type { AnalysisRun } from '../contracts/analysisRun'

/**
 * 「最近一次尝试」读口的服务端固定投影。
 *
 * 单列出来是为了让键集可被守卫：客户端那侧有一份精确键集校验（`marketAnalysisLatestAttemptFields`），
 * 服务端这里多出一个键，客户端会**静默返回 null**——读者看不到卡片，也没有任何报错。
 * 失败码在这里归一到已知闭集：未知码不印给读者，按「供应商错误」那一档兜。
 */
export type LatestAttemptView = Readonly<{
  id: string
  status: AnalysisRun['status']
  failureCode: string | null
  queuedAt: string
  evidenceCount: number
}>

/**
 * 失败码闭集与读侧状态归类由调用方注入：
 * - `errorCodes`：能力/产品声明的失败码表（未知码归一为其中的 `providerError`）；
 * - `displayStatusOf`：历史 failed 行恢复旧语义（如过时效 → stale、合法低分 → skipped）。
 */
export type LatestAttemptViewPolicy = Readonly<{
  errorCodes: Readonly<Record<string, string>> & Readonly<{ providerError: string }>
  displayStatusOf: (run: Readonly<{
    status: AnalysisRun['status']
    failureCode?: string | null
    failureDetailCode?: string | null
  }>) => AnalysisRun['status']
}>

export function latestAttemptView(
  run: Readonly<Pick<AnalysisRun, 'id' | 'status' | 'failureCode' | 'queuedAt'> & { failureDetailCode?: string | null }>,
  evidenceCount: number,
  policy: LatestAttemptViewPolicy
): LatestAttemptView {
  const knownCode = Object.values(policy.errorCodes).find(code => code === run.failureCode)
  return {
    id: run.id,
    // 历史行不改写：旧的 failed + event-stale / 合法低分读成 stale / skipped，别让它们再以 failed 进来。
    status: policy.displayStatusOf({
      status: run.status,
      failureCode: run.failureCode,
      failureDetailCode: run.failureDetailCode ?? null
    }),
    failureCode: run.failureCode ? knownCode ?? policy.errorCodes.providerError : null,
    queuedAt: run.queuedAt,
    evidenceCount
  }
}

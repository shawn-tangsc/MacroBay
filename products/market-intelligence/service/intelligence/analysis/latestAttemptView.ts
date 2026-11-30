import { MARKET_ANALYSIS_ERROR_CODES, type AnalysisRun } from '../../../contracts/marketAnalysisContracts'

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

export function latestAttemptView(
  run: Readonly<Pick<AnalysisRun, 'id' | 'status' | 'failureCode' | 'queuedAt'>>,
  evidenceCount: number
): LatestAttemptView {
  const knownCode = Object.values(MARKET_ANALYSIS_ERROR_CODES).find(code => code === run.failureCode)
  return {
    id: run.id,
    status: run.status,
    failureCode: run.failureCode ? knownCode ?? MARKET_ANALYSIS_ERROR_CODES.providerError : null,
    queuedAt: run.queuedAt,
    evidenceCount
  }
}

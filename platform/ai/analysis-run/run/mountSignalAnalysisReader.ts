export type SignalAnalysisRunState = Readonly<{ status: string; failureCode: string | null }>

export type SignalAnalysisReader<TRow = unknown> = Readonly<{
  rows: (changeHashes: readonly string[]) => readonly TRow[]
  runs: (runIds: readonly string[]) => Readonly<Record<string, SignalAnalysisRunState>>
  analysisOffByReader: () => boolean | Promise<boolean>
}>

/**
 * 把「分析到哪一步」的读口挂到公开查询上。
 *
 * 这一步单独成函数，是因为漏掉它不会有任何报错：卡片只是每次都读不到状态，读者看到的是
 * 一片红色感叹号。**挂载点式的依赖必须在装配层有一处被断言的调用**，否则测试里自己注入得好好的，
 * 生产环境从来没挂上，谁也不会发现。
 */
export function mountSignalAnalysisReader<TRow = unknown>(input: Readonly<{
  addReader: (reader: SignalAnalysisReader<TRow>) => void
  repository: Readonly<{
    listLatestSignalLedgerStates: SignalAnalysisReader<TRow>['rows']
    getRunsByIds: SignalAnalysisReader<TRow>['runs']
  }>
  /** 读者自己在设置里关了自动分析。 */
  analysisOffByReader: () => boolean | Promise<boolean>
}>): void {
  input.addReader({
    rows: changeHashes => input.repository.listLatestSignalLedgerStates(changeHashes),
    runs: runIds => input.repository.getRunsByIds(runIds),
    analysisOffByReader: input.analysisOffByReader
  })
}

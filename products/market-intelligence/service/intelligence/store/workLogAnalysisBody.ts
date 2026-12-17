import { analysisBodyOf, type AnalysisBody, type AnalysisBodyReader } from '../analysis/analysisBodyRead'

/**
 * 殿行展开的「这次分析写了什么」（Chief 2026-12-12）：把 `analysisBodyOf` 接到
 * `agent_hall_work_log.detail_ref.runId` 上。
 *
 * 抽成独立模块的理由与 `workLogInterpretationBody` 相同：殿的读口不认识分析仓储，
 * 装配根把分析库的读口传进来，reader 只拿一个「指针 → 正文」的函数。
 *
 * 四条边界：
 * 1. **只认 `runId` 指针**：别的 `detail_ref` 原样返回 `undefined`，不猜不拼；
 * 2. **正文原样**：段落由 `analysisBodyOf` 按读者顺序给，这里不翻译、不改写、不截断；
 * 3. **读不到就缺席**：没有摘要、行不在、解析炸了都返回 `undefined`——殿不画空块冒充「读到了」；
 * 4. **绝不自己拼正文**（用户 2026-12-12）：不许拿 `conclusion.summary` 之类兜底凑一段。
 */
export function analysisBodyResolverOf(
  reader: AnalysisBodyReader
): (detailRef: Readonly<Record<string, unknown>>) => AnalysisBody | undefined {
  return (detailRef) => {
    const runId = detailRef.runId
    if (typeof runId !== 'string' || runId === '') return undefined
    const reasonCode = typeof detailRef.reasonCode === 'string' && detailRef.reasonCode !== '' ? detailRef.reasonCode : undefined
    try {
      return analysisBodyOf(reader, runId, reasonCode === undefined ? {} : { reasonCode })
    } catch {
      return undefined
    }
  }
}

/**
 * 把分析正文读口接到殿的读口上（一行调用，装配根用它）。
 * 传进来的必须是**分析库**的读口（`getSummaryForRun` + `getRun`）。
 */
export function wireAnalysisBodyReader(
  workLog: Readonly<{ setAnalysisBodyReader?: (resolver: (detailRef: Readonly<Record<string, unknown>>) => AnalysisBody | undefined) => void }>,
  reader: AnalysisBodyReader
): void {
  workLog.setAnalysisBodyReader?.(analysisBodyResolverOf(reader))
}

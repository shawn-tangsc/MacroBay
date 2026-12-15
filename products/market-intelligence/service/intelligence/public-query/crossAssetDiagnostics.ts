import type { CrossAssetRange, CrossAssetSnapshot } from '../../../contracts/crossAssetObservationContracts'
import { analysisDiagnosticLog } from '../analysis/analysisDiagnosticLog'

/**
 * 跨资产读失败的**诊断**：原因分类与落盘出口。
 *
 * 从 `marketAnalysisContextQuery` 抽出来（那份文件贴着体积基线、只许变短）。这里只有两件事：
 * 把一次失败说成五类原因之一，以及把诊断行写进**产品日志**而不是 dev 终端。
 *
 * 为什么必须落盘：2026-12-07 那次「12 次里 1 次只剩一档」，失败原因只留在进程内存里，
 * `console.warn` 只进终端、`app.log` 一行都没有——于是读者只能看到「少了几档」，
 * 我们只能靠 job 表倒推，至今指不出根。
 */

/** 读失败的原因：只给排障的人看，进日志不进正文。 */
export function crossAssetFailureReason(error: unknown): string {
  if (!(error instanceof Error)) return 'unavailable'
  const name = error.name
  if (name === 'TimeoutError' || name === 'AbortError' || /timeout|timed out/iu.test(error.message)) return 'timeout'
  if (/invalid|parse|unexpected|json/iu.test(error.message)) return 'invalid-response'
  if (/rate|limit|429/iu.test(error.message)) return 'rate-limited'
  if (/credential|unauthor|403|401|forbidden/iu.test(error.message)) return 'credential-or-plan'
  return 'transport-unavailable'
}

/**
 * 诊断行写进**产品日志**（`app.log`），没有登记时才退回 stdout（headless / 窄测试）。
 *
 * 行本身是 JSON（`{ marker, ...fields }`）：产品日志按 `event` 分列，所以把 `marker` 取出来当事件名，
 * 其余字段原样带上；解析不了就整行塞进一个兜底事件，不静默丢。
 */
export function writeCrossAssetDiagnostic(line: string): void {
  const log = analysisDiagnosticLog()
  if (log === undefined) { console.warn(line); return }
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(line) as Record<string, unknown>
  } catch {
    log('warn', 'MI_ANALYSIS_CROSS_ASSET_DIAGNOSTIC', { detail: line.slice(0, 200) })
    return
  }
  const { marker, ...fields } = parsed
  log('warn', typeof marker === 'string' ? marker : 'MI_ANALYSIS_CROSS_ASSET_DIAGNOSTIC', fields)
}

/**
 * 每一档跨资产快照读一次，**失败的档位与原因逐个记下来**。
 *
 * 这份文件拥有「怎么读、失败怎么记」这一件事，调用方只拿到 `{ snapshots, failure }`：
 * 读到的按档留住，失败按 `range:reason` 拼成一句给日志。没有它，一次「只剩一档」就只剩
 * 「少了几档」这个事实，原因永远留在进程内存里（2026-12-07 现场）。
 */
export async function readCrossAssetSnapshots(input: Readonly<{
  ranges: readonly CrossAssetRange[]
  asOf: string
  query: (range: CrossAssetRange) => Promise<CrossAssetSnapshot | undefined>
}>): Promise<Readonly<{
  snapshots: ReadonlyMap<CrossAssetRange, CrossAssetSnapshot>
  failure: string | null
}>> {
  const snapshots = new Map<CrossAssetRange, CrossAssetSnapshot>()
  const failures: string[] = []
  for (const range of input.ranges) {
    try {
      const snapshot = await input.query(range)
      if (snapshot) snapshots.set(range, snapshot)
      else failures.push(`${range}:invalid-response`)
    } catch (error) {
      failures.push(`${range}:${crossAssetFailureReason(error)}`)
    }
  }
  return { snapshots, failure: failures.length === 0 ? null : failures.join(',') }
}

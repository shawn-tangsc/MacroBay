import type { CrossAssetSnapshot } from '../../../contracts/crossAssetObservationContracts'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '../../../contracts/marketAnalysisCaveats'

/**
 * 跨资产这一域的读取结果怎么落成**读者面**的 caveat（Chief 2026-12-07 定）。
 *
 * 四态分开，两种码，未接线**不写 caveat**：
 * - 读到 → 不写；
 * - 部分腿缺 → `cross-asset-legs-missing:纳指、美元`（读者可读名，不印 metric id）；
 * - 整段失败 → `cross-asset-read-failed`；
 * - **未接线**（headless / 测试装配）→ 一条都不写。否则每跑一条假故障，读者收到的是假警报。
 *
 * 技术原因（timeout / 抛错 / 校验拒）**只进日志**：把它写进读者文案，等于让读者替我们排查。
 * 从 `marketAnalysisContextQuery` 抽出来（那份文件是体积基线、只许变短）。
 */
const LEG_NAMES: Readonly<Record<string, string>> = Object.freeze({
  index: '纳指', btc: 'BTC', eth: 'ETH', dxy: '美元', gold: '黄金'
})

export function crossAssetCaveatsOf(input: Readonly<{
  caveats: Set<string>
  snapshots: readonly CrossAssetSnapshot[]
  asOf: string
  failure: string | null
  log: (line: string) => void
}>): void {
  const { caveats, snapshots, asOf, failure } = input
  if (failure === 'not-wired') return
  if (snapshots.length === 0) {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.crossAssetReadFailed)
    input.log(JSON.stringify({ marker: 'MI_ANALYSIS_CROSS_ASSET_READ_FAILED', asOf, reason: failure ?? 'unavailable' }))
    return
  }
  const missing = missingLegs(snapshots)
  if (missing.length === 0) return
  caveats.add(`${MARKET_ANALYSIS_CONTEXT_CAVEATS.crossAssetLegsMissing}:${missing.join('、')}`)
  input.log(JSON.stringify({ marker: 'MI_ANALYSIS_CROSS_ASSET_LEGS_MISSING', asOf, legs: missing }))
}

/** 哪几条腿在**所有**读到的那几份窗口里都没有收益读数（取并集：15 分钟缺、24 小时有也算读到）。 */
function missingLegs(snapshots: readonly CrossAssetSnapshot[]): readonly string[] {
  const seen = new Set<string>()
  for (const snapshot of snapshots) {
    const returns = (snapshot as unknown as { closedReturns?: Record<string, { state?: string } | undefined> }).closedReturns
    for (const [leg, value] of Object.entries(returns ?? {})) if (value?.state === 'available') seen.add(leg)
  }
  return Object.entries(LEG_NAMES).filter(([leg]) => !seen.has(leg)).map(([, name]) => name)
}

import type { CrossAssetSnapshot } from '../../../contracts/crossAssetObservationContracts'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '../../../contracts/marketAnalysisCaveats'

/**
 * 跨资产这一域的读取结果怎么落成**读者面**的 caveat（Chief 2026-12-07 定）。
 *
 * 四态分开，两种码，未接线**不写 caveat**：
 * - 读到 → 不写；
 * - 部分腿缺 → `cross-asset-legs-missing`（**裸码**：`caveats` 是裸字符串数组、没有参数位，
 *   腿名会原样上屏；哪几条腿由正文按结构化 `missing` 点名）；
 * - 整段失败 → `cross-asset-read-failed`；
 * - **未接线**（headless / 测试装配）→ 一条都不写。否则每跑一条假故障，读者收到的是假警报。
 *
 * 技术原因（timeout / 抛错 / 校验拒）**只进日志**：把它写进读者文案，等于让读者替我们排查。
 * 从 `marketAnalysisContextQuery` 抽出来（那份文件是体积基线、只许变短）。
 */
const LEG_NAMES: Readonly<Record<string, string>> = Object.freeze({
  index: '纳指', btc: 'BTC', eth: 'ETH', dxy: '美元', gold: '黄金'
})

/** 两条宏观腿：它们的读数在 `macroCurves` 里，不在 `closedReturns` 里。 */
const MACRO_LEGS = Object.freeze(['dxy', 'gold'] as const)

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
  // 码不带后缀（架构师裁定）：`caveats` 没有参数位，带腿名会原样上屏。腿名只进日志。
  caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.crossAssetLegsMissing)
  // 失败类型（timeout / 解析 / 上游码）**只进日志**：读者只看「哪几条腿没读到」，排障的人看这一行。
  // 没有它，间歇性跨资产失败永远只能靠 job 表倒推（2026-12-07 真机就是这样）。
  input.log(JSON.stringify({
    marker: 'MI_ANALYSIS_CROSS_ASSET_LEGS_MISSING', asOf, legs: missing,
    reason: failure ?? 'unavailable'
  }))
}

/**
 * 哪几条腿在**所有**读到的那几份窗口里都没有收益读数（取并集：15 分钟缺、24 小时有也算读到）。
 *
 * **每条腿按它自己的读数口径判**——这是 2026-12-07 修的那处常亮假警报：原先只查 `closedReturns`，
 * 而那里只有 `index` / `btc` / `eth`（`CrossAssetId` 闭集），美元与黄金在 `macroCurves` 里，
 * 于是它们**永远**算缺，从这段代码上线起每份快照都带这条 caveat，读者一周就脱敏。
 */
function missingLegs(snapshots: readonly CrossAssetSnapshot[]): readonly string[] {
  const seen = new Set<string>()
  for (const snapshot of snapshots) {
    /**
     * `closedReturns` 是**两层**：`closedReturns[腿][窗口] = { state, value }`。
     * 原先这里查的是 `closedReturns[腿].state`（第一层上根本没有 `state`），于是**五条腿永远全缺**——
     * 这条 caveat 从上线起每份快照都带，正是读者脱敏的原因。判据是「这条腿有没有任何一个窗口读到」。
     */
    const returns = (snapshot as unknown as {
      closedReturns?: Record<string, Record<string, { state?: string } | undefined> | undefined>
    }).closedReturns
    for (const [leg, windows] of Object.entries(returns ?? {})) {
      if (Object.values(windows ?? {}).some(window => window?.state === 'available')) seen.add(leg)
    }
    // 美元与黄金：`macroCurves` 里只要有一个非空收益点，这条腿就算读到了（缺的是那一点的窗口另算）。
    const macro = (snapshot as unknown as {
      macroCurves?: Record<string, readonly { returnPercent: number | null }[] | undefined>
    }).macroCurves
    for (const leg of MACRO_LEGS) {
      if ((macro?.[leg] ?? []).some(point => point.returnPercent !== null)) seen.add(leg)
    }
  }
  return Object.entries(LEG_NAMES).filter(([leg]) => !seen.has(leg)).map(([, name]) => name)
}

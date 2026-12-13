import type { CrossAssetSnapshot } from '../../../contracts/crossAssetObservationContracts'

/**
 * 核验用的一条「档位观测」：`regime_persisted(<档>)` 判的就是它（方案 186 §③）。
 *
 * 抽成独立文件有两个理由：
 * 1. `registerMarketAnalysisRuntime.ts` 是 671 行基线、只减不增——判断逻辑放这里，运行时只多一行调用；
 * 2. 判据必须一处：**只有判读状态是 `judged` 才给观测**；判不出（`undetermined`）或缺快照都返回
 *    `undefined`，核验那边据此判 `insufficient-data`（**不是成立**）。
 *
 * `observedAt` 用核验时刻本身：判读是从这一拍到快照算出来的，它没有自己的时间戳；
 * 拿别的时刻凑会让「窗口内」这条判据失真。
 */
export function regimeVerificationObservationOf(
  snapshot: CrossAssetSnapshot | undefined,
  asOf: string
): Readonly<{ observedAt: string; value: string }> | undefined {
  const reading = snapshot?.reading
  if (reading === undefined || reading.state !== 'judged') return undefined
  const value = typeof reading.scenario === 'string' ? reading.scenario : ''
  return value === '' ? undefined : Object.freeze({ observedAt: asOf, value })
}

import { analysisSchedulePolicy } from '../analysis/analysisSchedulePolicy'
import type { CrossAssetReading } from './crossAssetReading'

/**
 * 判读**判不出来**时的那一行诊断（Chief 2026-12-13 派工）。
 *
 * 为什么要补：用户问「为什么一个通知都没收到」，我们只能反查到「确认表没建」这一步——
 * 因为判读判不出来时**什么都不记**。判不出不是错误，是一个要能被解释的状态：
 * 缺哪条腿、样本不够、读数过期，还是这几条腿凑不成任何已知组合。
 *
 * 三条边界：
 * 1. **走产品日志出口**（`deps.log` → app.log），不进读者面：这是诊断，不是给读者的句子；
 * 2. **不改判读逻辑**：这里只读 `reading.state`，一个字都不参与判；
 * 3. **不许刷屏**：同一拍桶最多一行；原因连续不变时每 5 个步长最多一行；原因一变立刻记。
 */
export const MARKET_STATE_UNJUDGED_MARKER = 'MI_MARKET_STATE_READING_UNJUDGED'

export type UnjudgedReadingLog = (reading: CrossAssetReading, atMs: number) => void

/**
 * 造一个带节流的记录器：每个查询实例一份（同一进程内多个面板共用一条流时也只记一次）。
 *
 * 节流用**时间桶**而不是计数器：桶是判读自己的拍（5 分钟网格对齐扫描节拍），同一拍里无论被查
 * 多少次都只有一行；原因不变时再等 5 个节拍才记下一行，所以「整个周末都缺美元」不会写满日志。
 */
export function createUnjudgedReadingLog(input: Readonly<{
  log: (event: string, fields?: Readonly<Record<string, unknown>>) => void
  /** 拍宽（默认扫描节拍 15 分钟）。 */
  stepMs?: number
  /** 同一原因多久之后才再记一次（默认 5 个步长）。 */
  repeatEveryMs?: number
}>): UnjudgedReadingLog {
  const stepMs = input.stepMs ?? analysisSchedulePolicy.tickIntervalMs
  const repeatEveryMs = input.repeatEveryMs ?? 5 * stepMs
  let lastBucketMs: number | undefined
  let lastReason: string | undefined
  let lastLoggedAtMs: number | undefined

  return (reading, atMs) => {
    if (reading.state === 'judged') {
      // 判出来了：清掉原因，下一次判不出要立刻记（那不是「同一个原因又来了」）。
      lastReason = undefined
      return
    }
    const bucketMs = Math.floor(atMs / stepMs) * stepMs
    if (bucketMs === lastBucketMs) return
    if (lastReason === reading.reason && lastLoggedAtMs !== undefined && bucketMs - lastLoggedAtMs < repeatEveryMs) {
      lastBucketMs = bucketMs
      return
    }
    const fields: Record<string, unknown> = {
      reason: reading.reason,
      bucket: new Date(bucketMs).toISOString()
    }
    // 缺腿/停更时 reading 带 `leg`；「凑不成组合」不带——那说的是整套腿，不是某一条。
    if (reading.leg !== undefined) fields.leg = reading.leg
    input.log(MARKET_STATE_UNJUDGED_MARKER, fields)
    lastBucketMs = bucketMs
    lastReason = reading.reason
    lastLoggedAtMs = bucketMs
  }
}

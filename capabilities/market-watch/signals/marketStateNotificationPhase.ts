import type { MarketStateNotificationDependencies } from './marketStateNotificationWiring'
import { judgeMarketStateLegRecovery, type MarketStateLegAvailability } from './marketStateLegRecovery'
import { produceMarketStateNotifications } from './marketStateNotifiers'
import { sharpMoveTickBucketStart, type SharpMoveLeg } from './marketStateSharpMove'

/**
 * 一拍的通知相位：**读状态 → 判据 → 落状态 → 一次提交**。
 *
 * 顺序写死在这里，不是随便排的：
 *
 * - 先读再判：判据要的是这一拍的读取状态，晚一拍读就变成拿旧状态判新变化；
 * - 判完再落：`since_bucket` 只在这一状态真的变了时前进，先落就等于把判据的输入改了；
 * - 一次 tick 一次提交。
 *
 * 判据只调一次（`judgeMarketStateLegRecovery`），这里不重算任何阈值。
 */
export async function publishMarketStateNotifications(
  deps: MarketStateNotificationDependencies,
  asOf: string,
  /** 进程内已提交过的键：同一批喂两遍只提交一次。 */
  seen: Map<string, number>
): Promise<Readonly<{ legStatuses: number }>> {
  const bucket = sharpMoveTickBucketStart(asOf)
  // 拍桶读不出来就没有能去重、能放置的记录：这一拍不做，交给下一拍。
  if (bucket === undefined) return Object.freeze({ legStatuses: 0 })
  const reading = await deps.readLegStatus({ asOf })
  // 没有读口：这一拍什么都不判、不落、不发（不是「全都读不到」）。
  if (reading === undefined) return Object.freeze({ legStatuses: 0 })
  const landed = deps.previousLanded()
  const previousLanded: Partial<Record<SharpMoveLeg, MarketStateLegAvailability>> = {}
  for (const [leg, row] of landed) {
    // 库里三种状态 → 判据只认两种（能读 / 读不到）；`readable` 之外的都算读不到。
    previousLanded[leg as SharpMoveLeg] = row.state === 'readable' ? 'available' : 'missing'
  }
  const judgment = judgeMarketStateLegRecovery({
    tickBucketStart: bucket,
    indexSource: reading.indexSource,
    legs: reading.legStates,
    previousLanded
  })
  for (const leg of judgment.judged) {
    deps.landLegStatus({ leg, state: 'readable', bucket, updatedAt: asOf })
  }
  for (const missing of judgment.unjudged) {
    // 真实纳指不是「缺腿」：那是取数粒度，不写这一行，也不制造一次状态翻转。
    if (missing.reason === 'index-real') continue
    deps.landLegStatus({ leg: missing.leg, state: missing.reason, reason: missing.reason, bucket, updatedAt: asOf })
  }
  return produceMarketStateNotifications({
    legChanges: judgment.changes,
    submit: deps.submitNotification,
    seen
  })
}

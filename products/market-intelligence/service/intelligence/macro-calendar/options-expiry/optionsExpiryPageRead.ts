import type { DatabaseSync } from 'node:sqlite'

import type { MarketCalendarOptionsExpiry } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { readLatestOptionsExpirySnapshots } from './optionsExpirySnapshotStore'
import type { OptionsExpirySnapshot } from './optionsExpiryAggregator'

/**
 * 把快照表读成页面上的到期条（R46 §6）：**只有到期那几天**、一天一条，与 `dayNotes` 同形。
 *
 * 四态的判据全在这一个函数里，卡片与抽屉读同一份，所以两边不可能各说一套：
 * - 一条快照都没有、且这一张**从来没采到过** → `not-collected`（未接入）；
 * - 采到过，但这一天没有快照（或本轮只有一条腿） → `unreadable`（暂时读不到）；
 * - 本轮有快照但缺标的价 → `missing-underlying-price`（未提供）；
 * - 两条腿都在本轮、都有具体金额 → `available`，并给出合计。
 *
 * **本轮 = 该天两腿里最晚的 `observed_at`**，只有等于它的腿才带出：两条腿各自的时刻不同时，
 * 拿一条腿的时刻给另一条背书、或把两次采集的数拼成一个合计，都是「上一轮的数当这一轮」。
 */
/**
 * **源的状态，不是快照的年龄**（架构师 2026-11-25 阻断 1）。
 *
 * 库里有一行只说明「以前采到过」，不说明「这一轮有数」：采集停了两周，卡片照旧 `available`
 * 带金额、还不显示快照时刻，读者读到的是「现在 $1.2B」。所以这个读口必须知道两件事：
 * - `enabled`：读者还开着这个源吗（设置页的开关，来自源档案）；
 * - `lastFailureCode`：最近一轮采集成不成功（既有 option-skew 健康读口，**不另拍快照年龄阈值**）。
 *
 * 判断顺序写死在这里：**关掉 → 未接入；最近一轮失败 → 暂时读不到；两种情况都不出任何金额**。
 */
export type OptionsExpirySourceState = Readonly<{
  /** 没建过档案默认开（与日历域既有口径一致：没有档案 ≠ 关掉了）。 */
  enabled: boolean
  /** 最近一轮的失败码；`undefined` = 最近一轮没有失败。**任何失败码都算**，不挑是哪一种。 */
  lastFailureCode?: string
}>

export function readOptionsExpiryPageEntries(
  database: DatabaseSync,
  days: readonly string[],
  source: OptionsExpirySourceState = { enabled: true }
): readonly MarketCalendarOptionsExpiry[] {
  const wanted = [...new Set(days)].filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))
  if (wanted.length === 0) return Object.freeze([])
  // 源被关掉：这是「未接入」，不是「暂时读不到」——读者在设置页看到的就是已关闭。
  if (!source.enabled) {
    return Object.freeze(wanted.map((day) => Object.freeze({ day, state: 'not-collected' as const })))
  }
  // 最近一轮没成功：库里那一行是**上一轮**的，不许当这一轮发出去（金额一个都不出现）。
  if (source.lastFailureCode !== undefined) {
    return Object.freeze(wanted.map((day) => Object.freeze({ day, state: 'unreadable' as const })))
  }
  const snapshots = readLatestOptionsExpirySnapshots(database, wanted)
  if (snapshots.length === 0) {
    // 源开着、最近一轮也没失败，这些天却没有快照：
    // 表里一行都没有 ＝ 还没采到过（未接入）；表里采过别的天 ＝ 这几天暂时没有（读不到）。
    const everCollected = database.prepare('select 1 from mi_options_expiry_snapshots limit 1').get() !== undefined
    return Object.freeze(wanted.map((day) => Object.freeze({
      day,
      state: everCollected ? 'unreadable' as const : 'not-collected' as const
    })))
  }
  const byDay = new Map<string, Map<string, OptionsExpirySnapshot>>()
  for (const snapshot of snapshots) {
    const legs = byDay.get(snapshot.expiryDate) ?? new Map<string, OptionsExpirySnapshot>()
    legs.set(snapshot.currency, snapshot)
    byDay.set(snapshot.expiryDate, legs)
  }
  return Object.freeze(wanted.map((day) => projectEntry(day, byDay.get(day))))
}

function projectEntry(
  day: string,
  legs: ReadonlyMap<string, OptionsExpirySnapshot> | undefined
): MarketCalendarOptionsExpiry {
  if (legs === undefined) return Object.freeze({ day, state: 'unreadable' as const })
  const present = [legs.get('BTC'), legs.get('ETH')]
    .filter((snapshot): snapshot is OptionsExpirySnapshot => snapshot !== undefined)
  if (present.length === 0) return Object.freeze({ day, state: 'unreadable' as const })
  // 本轮 = 该天两腿里最晚的 `observed_at`；早一轮的腿一律丢掉（不混轮、不互相背书）。
  const snapshotAt = present
    .reduce((latest, snapshot) => snapshot.observedAt > latest ? snapshot.observedAt : latest, present[0]!.observedAt)
  const inRound = (currency: string) => present
    .find((snapshot) => snapshot.currency === currency && snapshot.observedAt === snapshotAt)
  const btcLeg = legOf(inRound('BTC'))
  const ethLeg = legOf(inRound('ETH'))
  // **合计只在两腿都有具体金额时才存在**：一条腿没数就不许落 `available`、更不许拿另一条腿当合计。
  if (btcLeg !== undefined && ethLeg !== undefined) {
    return Object.freeze({
      day, state: 'available' as const, snapshotAt,
      btc: btcLeg, eth: ethLeg,
      totalNotionalUsd: btcLeg.notionalUsd + ethLeg.notionalUsd
    })
  }
  // 本轮里有一条腿缺标的价 → 「未提供」；本轮只是少一条腿（或那条腿没数）→ 「暂时读不到」。
  const state = present.some((snapshot) => snapshot.observedAt === snapshotAt && snapshot.state === 'missing-underlying-price')
    ? 'missing-underlying-price' as const
    : 'unreadable' as const
  return Object.freeze({
    day, state, snapshotAt,
    ...(btcLeg === undefined ? {} : { btc: btcLeg }),
    ...(ethLeg === undefined ? {} : { eth: ethLeg })
  })
}

/** 一条腿：名义规模必有；看涨/看跌占比只在有 OI 时出现（两条一起出现，和必须为 1）。 */
function legOf(snapshot: OptionsExpirySnapshot | undefined): { notionalUsd: number; callShare?: number; putShare?: number } | undefined {
  if (snapshot === undefined || snapshot.notionalUsd === null) return undefined
  const total = snapshot.openInterestTotal
  if (!Number.isFinite(total) || total <= 0) return Object.freeze({ notionalUsd: snapshot.notionalUsd })
  return Object.freeze({
    notionalUsd: snapshot.notionalUsd,
    callShare: snapshot.openInterestCalls / total,
    putShare: snapshot.openInterestPuts / total
  })
}

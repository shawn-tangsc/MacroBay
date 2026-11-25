import type { DatabaseSync } from 'node:sqlite'

import type { MarketCalendarOptionsExpiry } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { readLatestOptionsExpirySnapshots } from './optionsExpirySnapshotStore'
import type { OptionsExpirySnapshot } from './optionsExpiryAggregator'

/**
 * 把快照表读成页面上的到期条（R46 §6）：**只有到期那几天**、一天一条，与 `dayNotes` 同形。
 *
 * 四态的判据全在这一个函数里，卡片与抽屉读同一份，所以两边不可能各说一套：
 * - 一条快照都没有、且这一张**从来没采到过** → `not-collected`（未接入）；
 * - 采到过，但这一天没有快照（或只有一条腿） → `unreadable`（暂时读不到）；
 * - 有快照但缺标的价 → `missing-underlying-price`（未提供）；
 * - 两条腿都有数、且**同一时刻** → `available`，并给出合计。
 *
 * 两条腿的观测时刻不同时**不拼**：宁可按「读不到」处理，也不把两次采集的数拼成一个合计
 * （那正是「同快照」判据要挡的）。
 */
export function readOptionsExpiryPageEntries(
  database: DatabaseSync,
  days: readonly string[]
): readonly MarketCalendarOptionsExpiry[] {
  const wanted = [...new Set(days)].filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))
  if (wanted.length === 0) return Object.freeze([])
  const snapshots = readLatestOptionsExpirySnapshots(database, wanted)
  if (snapshots.length === 0) {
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
  const btc = legs.get('BTC')
  const eth = legs.get('ETH')
  const missingPrice = btc?.state === 'missing-underlying-price' || eth?.state === 'missing-underlying-price'
  const both = btc !== undefined && eth !== undefined
    && btc.state === 'available' && eth.state === 'available'
  // 「同快照」：两个币种的快照必须是同一轮；不同时刻不拼合计。
  const sameRound = both && btc.observedAt === eth.observedAt
  if (sameRound) {
    const btcLeg = legOf(btc)
    const ethLeg = legOf(eth)
    return Object.freeze({
      day, state: 'available' as const, snapshotAt: btc.observedAt,
      ...(btcLeg === undefined ? {} : { btc: btcLeg }),
      ...(ethLeg === undefined ? {} : { eth: ethLeg }),
      // 合计只在两条腿都有数时出现（两条腿 num 都在，才可能走到这里）。
      totalNotionalUsd: (btc.notionalUsd ?? 0) + (eth.notionalUsd ?? 0)
    })
  }
  if (missingPrice) {
    const knownBtc = btc !== undefined && btc.state === 'available' ? legOf(btc) : undefined
    const knownEth = eth !== undefined && eth.state === 'available' ? legOf(eth) : undefined
    return Object.freeze({
      day, state: 'missing-underlying-price' as const,
      ...(knownBtc === undefined ? {} : { btc: knownBtc }),
      ...(knownEth === undefined ? {} : { eth: knownEth })
    })
  }
  // 只有一条腿（另一条这一轮没读到）：把已知的那条带出来，**不给合计**。
  const knownBtc = btc !== undefined && btc.state === 'available' ? legOf(btc) : undefined
  const knownEth = eth !== undefined && eth.state === 'available' ? legOf(eth) : undefined
  return Object.freeze({
    day, state: 'unreadable' as const,
    ...(knownBtc === undefined ? {} : { btc: knownBtc }),
    ...(knownEth === undefined ? {} : { eth: knownEth }),
    ...(btc === undefined && eth === undefined ? {} : { snapshotAt: (btc ?? eth)!.observedAt })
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

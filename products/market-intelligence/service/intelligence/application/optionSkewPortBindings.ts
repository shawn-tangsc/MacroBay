import type { DatabaseSync } from 'node:sqlite'

import {
  optionsExpirySnapshotPolicy,
  purgeOptionsExpiryDays,
  writeOptionsExpiryRound
} from '@capabilities/event-watch/browser'
import { registerOptionsExpiryWritePort } from '@capabilities/sentiment'

import {
  purgeOptionsExpirySnapshots,
  writeOptionsExpirySnapshots
} from '../macro-calendar/options-expiry/optionsExpirySnapshotStore'
import { writeOptionsExpiryMonthSchedule } from '../macro-calendar/options-expiry/optionsExpiryMonthScheduleStore'

/**
 * 产品装配：把期权到期规模的现有写实现绑到 sentiment 的写端口。
 *
 * 到期 = event-watch 运行时入口导出 options-expiry 写口后，改由 sentiment 直引、删本绑定与端口。
 */
export function registerLegacyOptionsExpiryWritePort(): void {
  registerOptionsExpiryWritePort((database) => {
    const db = database as DatabaseSync
    return Object.freeze({
      write: (snapshots) => writeOptionsExpirySnapshots(db, snapshots, optionsExpirySnapshotPolicy.sourceId),
      writeDays: (rows, round) => writeOptionsExpiryRound(db, rows, round, optionsExpirySnapshotPolicy.sourceId),
      writeMonths: (months, observedAt) => writeOptionsExpiryMonthSchedule(
        db, months, observedAt, optionsExpirySnapshotPolicy.sourceId
      ),
      purge: (today) => purgeOptionsExpirySnapshots(db, today) + purgeOptionsExpiryDays(db, today)
    })
  })
}

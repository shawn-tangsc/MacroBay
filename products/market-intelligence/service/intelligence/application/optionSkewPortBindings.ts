import type { DatabaseSync } from 'node:sqlite'

import {
  optionsExpirySnapshotPolicy,
  purgeOptionsExpiryDays,
  writeOptionsExpiryRound
} from '@capabilities/event-watch/browser'
import { registerOptionSkewLegacyWritePort } from '@capabilities/sentiment'

import {
  purgeOptionsExpirySnapshots,
  writeOptionsExpirySnapshots
} from '../macro-calendar/options-expiry/optionsExpirySnapshotStore'
import { writeOptionsExpiryMonthSchedule } from '../macro-calendar/options-expiry/optionsExpiryMonthScheduleStore'

/**
 * 产品装配：把期权到期规模的现有写实现绑到 sentiment 的写端口。
 *
 * 绑定逻辑已迁入 `capabilities/sentiment/application/optionSkewPortBindings.ts`；这里只提供
 * event-watch 的日表写入与产品过渡期的旧表写实现（包内不 import 产品），调用签名不变。
 * 到期 = event-watch 运行时入口导出 options-expiry 写口后，删本绑定与端口。
 */
export function registerLegacyOptionsExpiryWritePort(): void {
  registerOptionSkewLegacyWritePort({
    writeSnapshots: (database, snapshots) => writeOptionsExpirySnapshots(
      database as DatabaseSync, snapshots, optionsExpirySnapshotPolicy.sourceId
    ),
    writeDays: (database, rows, round) => writeOptionsExpiryRound(
      database as DatabaseSync, rows, round, optionsExpirySnapshotPolicy.sourceId
    ),
    writeMonths: (database, months, observedAt) => writeOptionsExpiryMonthSchedule(
      database as DatabaseSync, months, observedAt, optionsExpirySnapshotPolicy.sourceId
    ),
    purge: (database, today) => purgeOptionsExpirySnapshots(database as DatabaseSync, today)
      + purgeOptionsExpiryDays(database as DatabaseSync, today)
  })
}

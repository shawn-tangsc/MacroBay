#!/usr/bin/env tsx
/**
 * 通知中心旧记录的离线清理入口（2026-12-12）。
 *
 * 必须**先完全退出应用**再跑：运行中的主进程会重写 `notifications.json`，从外部改会被覆盖回来。
 *
 * 用法（在仓库根目录）：
 *   npx tsx scripts/notification-center-clear.mts --dry-run
 *   npx tsx scripts/notification-center-clear.mts --all --yes
 *   npx tsx scripts/notification-center-clear.mts --older-than 2026-12-12T04:00:00Z --yes
 *   npx tsx scripts/notification-center-clear.mts --event market-intelligence.analysis.conclusion --yes
 *
 * 行为：先把整份 JSON 备份到 `platform/notifications-backup-<UTC时间戳>.json`，
 * 再按条件删除、经 store 归一化后原子写回，最后打印「删除前 / 删除 / 删除后」三行对账。
 * 不带 `--yes` 时只做备份 + 打印将要删除的条数（等同于 dry-run 的收尾）。
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { copyFile, stat } from 'node:fs/promises'

import { readJsonFileRecovering, writeJsonFileAtomically } from '../platform/storage/jsonFileStorage'
import { normalizeNotificationStoreState, type NotificationStoreState } from '../platform/notifications/store/notificationStore'

type Args = {
  userData: string
  dryRun: boolean
  yes: boolean
  all: boolean
  olderThan?: string
  event?: string
}

function parseArgs(argv: readonly string[]): Args {
  const args: Args = {
    userData: join(homedir(), 'Library', 'Application Support', 'MacroBay'),
    dryRun: false,
    yes: false,
    all: false
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!
    if (arg === '--dry-run') args.dryRun = true
    else if (arg === '--yes') args.yes = true
    else if (arg === '--all') args.all = true
    else if (arg === '--user-data') args.userData = argv[++index] ?? args.userData
    else if (arg === '--older-than') args.olderThan = argv[++index]
    else if (arg === '--event') args.event = argv[++index]
  }
  return args
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  const file = join(args.userData, 'platform', 'notifications.json')
  await stat(file).catch(() => {
    throw new Error(`not found: ${file}（用 --user-data 指定应用数据目录）`)
  })

  const stamp = new Date().toISOString().replace(/[:.]/gu, '-')
  const backup = join(args.userData, 'platform', `notifications-backup-${stamp}.json`)
  await copyFile(file, backup)

  const raw = await readJsonFileRecovering(file)
  const state = normalizeNotificationStoreState(raw ?? {})
  const before = state.records.length

  const cutoff = args.olderThan === undefined ? undefined : Date.parse(args.olderThan)
  const kept = state.records.filter((record) => {
    if (args.event !== undefined && record.eventTypeId !== args.event) return true
    if (args.all) return false
    if (cutoff !== undefined) {
      const created = Date.parse(record.createdAt)
      // 时间读不出来的保守留下：宁可少删，不误删。
      return !Number.isFinite(created) || created >= cutoff
    }
    return true
  })
  const removed = before - kept.length

  console.log(`backup: ${backup}`)
  console.log(`before: ${before}`)
  console.log(`will-remove: ${args.all || cutoff !== undefined || args.event !== undefined ? removed : 0}`)

  if (args.dryRun || !args.yes) {
    console.log('verdict: dry-run（未写回；确认后加 --yes）')
    return
  }

  const next: NotificationStoreState = { ...state, records: kept }
  await writeJsonFileAtomically(file, next)
  const check = normalizeNotificationStoreState(await readJsonFileRecovering(file) ?? {})
  console.log(`after: ${check.records.length}`)
  console.log(`reconciled: ${before - removed === check.records.length ? 'ok' : 'MISMATCH'}`)
}

await main()

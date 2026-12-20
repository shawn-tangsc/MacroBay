import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { projectTriggerStatus, type TriggerStatusRow } from '@capabilities/market-open'
import { signalEvidenceOptions } from '../signals/moduleSignalEvidence'
import { createWorkLogStore } from './workLogStore'

/**
 * 殿行「迟到补跑」是**读口现算**的（Chief 2026-12-15 拍口子）：
 * 库里只存 `session` 与 `queuedAt`（时区无关），每一读按**当前读者时区**用同一个
 * `slotCatchUpOf` 算——与时间轴那一行共用同一函数与时区来源，换时区两边一起变。
 *
 * 这也意味着 a0c3beec6 写下的旧行（只有布尔）不能再被信任：缺 `queuedAt` 就不画这一格。
 */

const WORK_KEY = 'run:mi-ar-1'

function storeWith(timeZone: string) {
  const store = createWorkLogStore(withRunsTable(), { readerTimeZoneOf: () => timeZone })
  return store
}

/**
 * 读口判「正文还在不在」时会查 `mi_analysis_runs`（生产库由分析库建）；这一条只测殿行投影，
 * 建一张最小表并放上这一跑即可，不把分析库整套迁进来。
 */
function withRunsTable(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  database.exec('create table mi_analysis_runs (id text primary key)')
  database.prepare('insert into mi_analysis_runs (id) values (?)').run('mi-ar-1')
  return database
}

function appendRooster(store: ReturnType<typeof storeWith>, payload: Readonly<Record<string, unknown>>): void {
  store.appendWorkLog({
    workKey: WORK_KEY,
    revision: 1,
    actorKey: 'zodiac-rooster',
    eventKind: 'work',
    status: 'succeeded',
    occurredAt: '2026-12-15T00:00:30.000Z',
    recordedAt: '2026-12-15T00:00:30.000Z',
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.rooster.aiAction',
    titleParams: { object: '亚洲盘 · BTC/ETH' },
    detailRef: { runId: 'mi-ar-1' },
    payload,
    moduleId: 'market-intelligence'
  })
}

/** 与时间轴同源的账本行（`queued` 才会投影出 slotOpenAt / slotDelayed）。 */
const queuedRow = (triggerKey: string, queuedAt: string): TriggerStatusRow => ({
  triggerKey,
  reasonCode: `session-slot-${triggerKey.split('.')[1]}`,
  decision: 'queued',
  createdAt: new Date(Date.parse(queuedAt) - 60_000).toISOString()
})

function lateCatchUpOf(store: ReturnType<typeof storeWith>): unknown {
  return store.detail(WORK_KEY).items.at(-1)?.computedFields?.lateCatchUp
}

describe('殿行迟到补跑：读口现算，与时间轴同一函数', () => {
  it('同一跑换读者时区，殿与时间轴一起变（上海 30 秒内＝否，纽约 11 小时＝是）', () => {
    // 亚洲开盘 08:00：00:00:30Z 在上海是 08:00:30（30 秒，容忍内＝否）；
    // 在纽约，最近一次亚洲开盘是 11 小时前——同一份存储、同一跑，换时区结论必须跟着变。
    const queuedAt = '2026-12-15T00:00:30.000Z'
    const triggerKey = 'schedule.asia.open'
    for (const [timeZone, expected] of [['Asia/Shanghai', false], ['America/New_York', true]] as const) {
      const store = storeWith(timeZone)
      appendRooster(store, { session: 'asia', queuedAt })
      const projected = projectTriggerStatus([queuedRow(triggerKey, queuedAt)], { id: 'mi-ar-1', triggerKey, queuedAt }, timeZone, signalEvidenceOptions())
      expect(projected?.slotDelayed, `${timeZone} 时间轴`).toBe(expected)
      expect(lateCatchUpOf(store), `${timeZone} 殿与时间轴不一致`).toBe(expected)
    }
  })

  it('旧行只有布尔、没有 queuedAt：不画这一格，也不拿旧布尔当真相', () => {
    const store = storeWith('Asia/Shanghai')
    // a0c3beec6 写下的行形状：session 加一个按当时时区算好的布尔，没有 queuedAt。
    appendRooster(store, { session: 'asia', lateCatchUp: true })
    const item = store.detail(WORK_KEY).items.at(-1)
    expect(item?.computedFields).toBeUndefined()
    // 存量布尔从读口的 payload 投影里被忽略：现算覆盖存储，旧口径不再上屏。
    expect(item?.payload).not.toHaveProperty('lateCatchUp')
    expect(item?.payload?.session).toBe('asia')
  })

  it('没有读者时区就不算（不知道 ≠ 准时）：这一格缺席', () => {
    const store = createWorkLogStore(withRunsTable())
    appendRooster(store, { session: 'asia', queuedAt: '2026-12-15T00:00:30.000Z' })
    expect(store.detail(WORK_KEY).items.at(-1)?.computedFields).toBeUndefined()
  })
})

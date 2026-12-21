import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createWorkLogStore } from '@platform/agent-hall'
import { isReportableWorkLogOf } from '@platform/agent-hall/read/workLogListFilter'

/**
 * 「进行中」与「失败」的子鼠行必须出得去（用户 2026-12-15：殿里看不到子鼠在跑，也看不到失败）。
 *
 * 根因两条，分别钉在这里：
 * ① 可汇报判据只认 有对象 / 有摘要 / 有记录数 / 对账过；`running` 那行还没有摘要（摘要在结论落库后
 *    才算得出），`failed` 那行可能一条内容都没有——四条全不满足，整行被筛掉。
 * ② 手动跑那一路连内容分支都没接上（`runContentOf` 里没有子鼠那一支），行里只剩用量，同样被筛掉。
 *
 * 判据：状态本身是内容——`running` / `failed` 必留；`skipped` 仍按 12-11 的边界不进殿。
 */
const T0 = '2026-12-15T00:00:01.000Z'

function harness() {
  const database = new DatabaseSync(':memory:')
  // 写入口会按 runId 回查分析库拿触发键（`runFacts`）：这里给最小的一张表，证的是「行形状」。
  database.exec('create table mi_analysis_runs (id text primary key, trigger_key text, module_id text)')
  database.prepare('insert into mi_analysis_runs (id, trigger_key, module_id) values (?,?,?)')
    .run('mi-ar-1', 'manual.refresh', 'market-state')
  return { database, workLog: createWorkLogStore(database) }
}

/** 子鼠的一运行行：对象与摘要都空，只有一个 runId 指针——就是真机那两条的样子。 */
function appendRunRow(
  workLog: ReturnType<typeof createWorkLogStore>,
  status: 'running' | 'failed' | 'skipped',
  extra: Readonly<Record<string, unknown>> = {}
): void {
  workLog.appendWorkLog({
    actorKey: 'zodiac-rat',
    moduleId: 'market-state',
    eventKind: 'work',
    ...(status === 'skipped' ? { triggerRuleId: 'signal.market-state.range-break-btc' } : {}),
    status,
    workKey: 'run:mi-ar-1',
    revision: 1,
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.rat.aiAction',
    titleParams: {},
    occurredAt: T0,
    recordedAt: T0,
    detailRef: { runId: 'mi-ar-1', ...extra }
  } as never)
}

describe('子鼠：进行中与失败的行要进得了殿', () => {
  it('running 行没有对象与摘要也进殿（它是「现在在跑」这件事本身）', () => {
    const h = harness()
    appendRunRow(h.workLog, 'running')

    const page = h.workLog.list({ limit: 10, reportableOnly: true })
    expect(page.items.map(item => item.workKey)).toEqual(['run:mi-ar-1'])
    expect(page.items[0]!.status).toBe('running')
    h.database.close()
  })

  it('failed 行带失败码也进殿，状态与码都带得出去', () => {
    const h = harness()
    appendRunRow(h.workLog, 'failed', { failureCode: 'analysis-empty-answer' })

    const page = h.workLog.list({ limit: 10, reportableOnly: true })
    expect(page.items.map(item => [item.workKey, item.status])).toEqual([['run:mi-ar-1', 'failed']])
    // 失败码跟着这一行出去，殿骨架才有东西显示「为什么失败」。
    expect(page.items[0]!.detailRef.failureCode).toBe('analysis-empty-answer')
    h.database.close()
  })

  it('skipped 不因这条放开而进殿（12-11 的边界不动）', () => {
    const h = harness()
    appendRunRow(h.workLog, 'skipped')
    expect(h.workLog.list({ limit: 10, reportableOnly: true }).items).toEqual([])
    // 判据本身也这么说：`skipped` 不在「状态即内容」那两档里。
    expect(isReportableWorkLogOf({
      actorKey: 'zodiac-rat', status: 'skipped', titleParams: {}, detailRef: {}
    })).toBe(false)
    expect(isReportableWorkLogOf({
      actorKey: 'zodiac-rat', status: 'running', titleParams: {}, detailRef: {}
    })).toBe(true)
    h.database.close()
  })
})

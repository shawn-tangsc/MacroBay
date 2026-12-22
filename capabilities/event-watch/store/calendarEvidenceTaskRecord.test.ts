import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { createWorkLogStoreCore as createWorkLogStore } from '@platform/agent-hall/store/workLogStoreCore'
import { createEvidenceTaskRecorder } from '@capabilities/event-watch'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})

/**
 * **任务链**（Chief 2026-12-12）：`calendar-evidence:<requestKey>`，一行一个阶段变化，
 * 阶段只放 `step` 附注（accepted → working → final），状态仍用既有五态、不新增枚举。
 * 与 W7 的尝试行并存：任务链回答「这一单什么状态」，尝试行回答「这一次试了什么」。
 */
const openDatabase = (): DatabaseSync => {
  const database = new DatabaseSync(':memory:')
  createWorkLogStore(database)
  return database
}

const rowsOf = (database: DatabaseSync): Array<Record<string, unknown>> =>
  database.prepare(`select work_key, revision, status, payload_json, detail_ref_json from agent_hall_work_log
    order by revision`).all() as Array<Record<string, unknown>>

describe('日历取证任务链：三行、step 附注、幂等', () => {
  it('accepted → working（带群名）→ final：同一 workKey、revision 递增、阶段只在 payload.step', () => {
    const database = openDatabase()
    const record = createEvidenceTaskRecorder({ database, workLog: createWorkLogStore(database) })
    const base = { requestKey: 'consensus|US|US.CPI.NSA.YOY|2026-11', occurredAt: '2026-12-12T01:00:00.000Z',
      objectKey: 'US|US.CPI.NSA.YOY|2026-11' }
    expect(record({ ...base, status: 'running', step: 'accepted' })).toBe(true)
    expect(record({ ...base, occurredAt: '2026-12-12T01:00:01.000Z', status: 'running', step: 'working',
      groupName: '取证·美国核心 CPI 年率' })).toBe(true)
    expect(record({ ...base, occurredAt: '2026-12-12T01:10:00.000Z', status: 'succeeded', step: 'final' })).toBe(true)

    const rows = rowsOf(database)
    expect(rows.map((row) => [row.revision, row.status])).toEqual([
      [1, 'running'], [2, 'running'], [3, 'succeeded']])
    expect(new Set(rows.map((row) => row.work_key)))
      .toEqual(new Set(['calendar-evidence:consensus|US|US.CPI.NSA.YOY|2026-11']))
    expect(rows.map((row) => (JSON.parse(String(row.payload_json)) as { step?: string }).step))
      .toEqual(['accepted', 'working', 'final'])
    // 群名是附注：进 payload 与指针，不进状态枚举。
    expect(JSON.parse(String(rows[1].payload_json))).toMatchObject({ groupName: '取证·美国核心 CPI 年率' })
    expect(JSON.parse(String(rows[1].detail_ref_json))).toMatchObject({
      requestKey: 'consensus|US|US.CPI.NSA.YOY|2026-11', objectKey: 'US|US.CPI.NSA.YOY|2026-11',
      groupName: '取证·美国核心 CPI 年率' })
    database.close()
  })

  it('同阶段同状态重复写（重放/重启补记）不追加第二行', () => {
    const database = openDatabase()
    const record = createEvidenceTaskRecorder({ database, workLog: createWorkLogStore(database) })
    const entry = { requestKey: 'k', occurredAt: '2026-12-12T01:00:00.000Z', status: 'running' as const,
      step: 'accepted' as const }
    expect(record(entry)).toBe(true)
    expect(record(entry), '同一阶段重复补记只留一行').toBe(false)
    // 阶段真的往前走才追加。
    expect(record({ ...entry, occurredAt: '2026-12-12T01:00:02.000Z', step: 'working' })).toBe(true)
    expect(rowsOf(database)).toHaveLength(2)
    database.close()
  })

  it('摘要只说人话、不出现裸码；原因码仍在 detailRef 里（用户 2026-12-12）', () => {
    const database = openDatabase()
    const record = createEvidenceTaskRecorder({ database, workLog: createWorkLogStore(database) })
    const cases = [
      ['expired', '已过补值窗口，不再重试'],
      ['attempts-exhausted', '补了 6 次没补到，已停'],
      ['not-found', '没找到值'],
      ['source-error', '来源这几次没给']
    ] as const
    cases.forEach(([code], index) => {
      record({ requestKey: `k-${code}`, occurredAt: `2026-12-12T0${index + 1}:00:00.000Z`,
        status: 'failed', step: 'final', reasonCode: code })
    })
    const rows = database.prepare(`select payload_json, detail_ref_json from agent_hall_work_log
      where work_key like 'calendar-evidence:k-%'`).all() as Array<{ payload_json: string; detail_ref_json: string }>
    expect(rows).toHaveLength(cases.length)
    for (const [index, [code, human]] of cases.entries()) {
      const payload = JSON.parse(rows[index].payload_json) as { summary: string }
      const detail = JSON.parse(rows[index].detail_ref_json) as { reasonCode?: string }
      expect(payload.summary, `${code} 要说人话`).toContain(human)
      // 摘要里不许出现裸码（读者看不懂），机器要查的那一格仍在。
      expect(payload.summary, `${code} 的裸码不许上屏`).not.toContain(code)
      expect(detail.reasonCode, '码必须留着供机器查').toBe(code)
    }
    database.close()
  })

  it('终态失败带原因码进指针，状态不用自由文本', () => {
    const database = openDatabase()
    const record = createEvidenceTaskRecorder({ database, workLog: createWorkLogStore(database) })
    record({ requestKey: 'k2', occurredAt: '2026-12-12T02:00:00.000Z', status: 'failed', step: 'final',
      reasonCode: 'attempts-exhausted' })
    const [row] = rowsOf(database)
    expect(row.status).toBe('failed')
    expect(JSON.parse(String(row.detail_ref_json))).toMatchObject({ reasonCode: 'attempts-exhausted' })
    database.close()
  })
})

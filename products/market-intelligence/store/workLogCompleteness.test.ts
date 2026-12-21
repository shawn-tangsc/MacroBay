import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { POST_RUN_SOURCE_IPC_METHODS } from '@capabilities/we-media'
import { migrateAnalysisSchema } from '@platform/ai/analysis-run/store/migration'
import { createWorkLogStore } from '@platform/agent-hall'
import { WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE } from '@platform/agent-hall/read/workLogFacts'

/**
 * 「记录不全」巡检读口（用户 2026-12-11）：只报事实——哪只、几条不全、缺哪个字段、抽样 workKey。
 * 判据全从行自身算：对象=title_params.object、摘要=payload.summary、证据=detail_ref 非空；
 * cutoff 之前的行属历史，不进判定，只报总数。
 */
function store(): ReturnType<typeof createWorkLogStore> {
  const database = new DatabaseSync(':memory:')
  migrateAnalysisSchema(database, 8)
  return createWorkLogStore(database)
}

const base = {
  revision: 1,
  actorKey: 'zodiac-rat' as const,
  eventKind: 'work' as const,
  status: 'succeeded' as const,
  recordedAt: '2026-12-11T10:00:00.000Z',
  titleKey: 'pages.intelligence.portal.dashboard.workLog.title.rat.aiAction',
  moduleId: 'market-state'
}

describe('workLog.completeness（只读巡检）', () => {
  it('完整的一条不算；缺对象/摘要/证据各记一次；抽样带 workKey', () => {
    const log = store()
    log.appendWorkLog({
      ...base, workKey: 'run:complete', occurredAt: '2026-12-11T10:00:00.000Z',
      titleParams: { object: 'BTC · 4H 区间' },
      payload: { summary: '状态 已完成；原因 none' },
      detailRef: { runId: 'run-1' }
    })
    log.appendWorkLog({
      ...base, workKey: 'run:empty', occurredAt: '2026-12-11T11:00:00.000Z',
      titleParams: {}, payload: {}, detailRef: {}
    })
    const report = log.completeness()
    const rat = report.byActor.find((entry) => entry.actorKey === 'zodiac-rat')
    expect(rat).toBeDefined()
    expect(rat!.total).toBe(2)
    expect(rat!.incomplete).toBe(1)
    expect(rat!.missing).toEqual({ object: 1, summary: 1, evidence: 1 })
    expect(rat!.samples).toContain('run:empty')
  })

  it('占位值也算缺（拿不到 ≠ 有内容），但历史行（cutoff 之前）不进判定只报总数', () => {
    const log = store()
    log.appendWorkLog({
      ...base, workKey: 'run:placeholder', occurredAt: '2026-12-11T10:00:00.000Z',
      titleParams: { object: WORK_LOG_OBJECT_UNAVAILABLE },
      payload: { summary: WORK_LOG_SUMMARY_UNAVAILABLE },
      detailRef: { id: 'x' }
    })
    log.appendWorkLog({
      ...base, workKey: 'run:old', occurredAt: '2026-12-10T10:00:00.000Z',
      titleParams: {}, payload: {}, detailRef: {}
    })
    const report = log.completeness()
    const rat = report.byActor.find((entry) => entry.actorKey === 'zodiac-rat')!
    expect(rat.total).toBe(1)
    expect(rat.incomplete).toBe(1)
    expect(rat.missing).toEqual({ object: 1, summary: 1, evidence: 0 })
    expect(report.historical).toBe(1)
  })

  it('占位不许进库：summary 含「对象未提供」→ 不写 summary，改记 completeness', () => {
    const database = new DatabaseSync(':memory:')
    migrateAnalysisSchema(database, 8)
    const log = createWorkLogStore(database)
    log.appendWorkLog({
      ...base, workKey: 'run:placeholder-write', occurredAt: '2026-12-11T12:00:00.000Z',
      titleParams: { object: WORK_LOG_OBJECT_UNAVAILABLE },
      payload: { summary: `运行状态：${WORK_LOG_OBJECT_UNAVAILABLE}；状态 failed` },
      detailRef: {}
    })
    const row = database.prepare('select title_params_json, payload_json from agent_hall_work_log where work_key=?').get('run:placeholder-write') as { title_params_json: string; payload_json: string }
    const payload = JSON.parse(row.payload_json) as Record<string, unknown>
    const titleParams = JSON.parse(row.title_params_json) as Record<string, unknown>
    expect(payload.summary).toBeUndefined()
    expect(payload.completeness).toEqual(expect.arrayContaining(['object', 'summary', 'evidence']))
    expect(titleParams.object).toBeUndefined()
    expect(row.payload_json).not.toContain('对象未提供')
  })

  it('殿读口已改走平台通道：产品 IPC 常量表只剩发帖记录只读口', () => {
    expect(Object.keys(POST_RUN_SOURCE_IPC_METHODS)).toEqual(['postRunSource'])
    expect(Object.values(POST_RUN_SOURCE_IPC_METHODS)).not.toContain('workLog.completeness')
  })
})

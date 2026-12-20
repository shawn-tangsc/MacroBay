import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it, vi } from 'vitest'

import type { AnalysisWorkRecordContext } from '@platform/ai/analysis-run/contracts/hooks'

import { sessionOpenWorkLogRunContentProvider } from '../records/sessionOpenRowContent'
import {
  MARKET_OPEN_GOLDEN_AS_OF,
  marketOpenGoldenRun
} from './__fixtures__/golden/sessionOpenGoldenFixture'
import { marketOpenAnalysisHookContributions } from './hooks'
import { buildSessionOpenWorkRecord } from './sessionOpenWorkRecord'

const GOLDEN = new URL('./__fixtures__/golden/', import.meta.url)
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, GOLDEN), 'utf8')) as T

const snapshot = read<AnalysisWorkRecordContext['snapshot']>('snapshot.json')
const validateFixture = read<Record<string, Readonly<{ raw: string; verdict: Readonly<{ ok: boolean; value?: Record<string, unknown> }> }>>>('validateOutput.json')
const accepted = validateFixture.valid!.verdict.value!
const recordsFixture = read<{
  committed: { summary: Readonly<Record<string, unknown>> & { sessionNarrative?: Record<string, unknown> } }
  workRecord: { actorKey: string; rowContent: Readonly<{ payload: Readonly<Record<string, unknown>> }> }
}>('records.json')
const summaryWithNarrative = recordsFixture.committed.summary
const acceptedWithNarrative = {
  ...accepted,
  sessionNarrative: summaryWithNarrative.sessionNarrative
}

function contextOf(overrides: Readonly<Record<string, unknown>> = {}): AnalysisWorkRecordContext {
  return {
    run: { ...marketOpenGoldenRun, ...overrides },
    now: MARKET_OPEN_GOLDEN_AS_OF,
    timeZone: 'Asia/Shanghai',
    snapshot,
    output: acceptedWithNarrative
  }
}

function databaseWithSummary(summary: Readonly<Record<string, unknown>> | undefined): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  database.exec('create table mi_analysis_summaries (analysis_run_id text, version integer, payload_json text)')
  if (summary !== undefined) {
    database.prepare('insert into mi_analysis_summaries (analysis_run_id, version, payload_json) values (?,?,?)')
      .run(marketOpenGoldenRun.id, 1, JSON.stringify(summary))
  }
  return database
}

describe('W2 market-open buildWorkRecord / 内容 provider', () => {
  it('provider 走平台标准入参，内容与切前 workRecord 基线一致', () => {
    const database = databaseWithSummary(summaryWithNarrative)
    const content = sessionOpenWorkLogRunContentProvider({
      database,
      runId: marketOpenGoldenRun.id,
      status: 'succeeded',
      triggerKey: marketOpenGoldenRun.triggerKey,
      queuedAt: marketOpenGoldenRun.queuedAt
    })
    expect(content).toEqual(recordsFixture.workRecord.rowContent)
    expect(content?.payload).toMatchObject({ session: 'asia', queuedAt: marketOpenGoldenRun.queuedAt })
    expect(String(content?.payload?.summary)).toContain('过去 8 小时')
    database.close()
  })

  it('buildWorkRecord 与 provider 同一份 payload，含 actor，且只产内容、不带写库副作用', () => {
    const database = databaseWithSummary(summaryWithNarrative)
    const record = buildSessionOpenWorkRecord(contextOf())!
    const content = sessionOpenWorkLogRunContentProvider({
      database,
      runId: marketOpenGoldenRun.id,
      status: 'succeeded',
      triggerKey: marketOpenGoldenRun.triggerKey,
      queuedAt: marketOpenGoldenRun.queuedAt
    })
    if (content === undefined) throw new Error('work log content provider returned undefined')
    expect(record.actorKey).toBe('zodiac-rooster')
    expect(record.workKey).toBe(`run:${marketOpenGoldenRun.id}`)
    expect(record.titleKey).toBe('pages.intelligence.portal.dashboard.workLog.title.rooster.aiAction')
    expect(record.titleParams).toBeUndefined()
    expect(record.payload).toEqual(content.payload)
    expect(record.moduleId).toBeNull()
    expect(record.detailRef).toEqual({ runId: marketOpenGoldenRun.id })
    database.close()
  })

  it('别人的触发键或非成功状态返回 undefined，不替别人的记录编内容', () => {
    expect(buildSessionOpenWorkRecord(contextOf({ triggerKey: 'signal.market-state.range-break-btc', moduleId: 'market-state' }))).toBeUndefined()
    const database = databaseWithSummary(summaryWithNarrative)
    expect(sessionOpenWorkLogRunContentProvider({
      database,
      runId: marketOpenGoldenRun.id,
      status: 'succeeded',
      triggerKey: 'signal.market-state.range-break-btc',
      queuedAt: marketOpenGoldenRun.queuedAt
    })).toBeUndefined()
    expect(sessionOpenWorkLogRunContentProvider({
      database,
      runId: marketOpenGoldenRun.id,
      status: 'failed',
      triggerKey: marketOpenGoldenRun.triggerKey,
      queuedAt: marketOpenGoldenRun.queuedAt
    })).toBeUndefined()
    database.close()
  })

  it('正文读不到时两条路径都只写场次与排队时刻、不留具名占位，provider 仍记诊断', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const database = databaseWithSummary({ conclusion: { summary: '只有结论、没有四段。' } })
    const content = sessionOpenWorkLogRunContentProvider({
      database,
      runId: marketOpenGoldenRun.id,
      status: 'succeeded',
      triggerKey: marketOpenGoldenRun.triggerKey,
      queuedAt: marketOpenGoldenRun.queuedAt
    })
    const record = buildSessionOpenWorkRecord({
      ...contextOf(),
      output: { conclusion: { summary: '只有结论、没有四段。' } }
    })!
    expect(content).toEqual({ payload: { session: 'asia', queuedAt: marketOpenGoldenRun.queuedAt } })
    expect(record.payload).toEqual(content?.payload)
    expect(content?.payload).not.toHaveProperty('summary')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('MI_WORKLOG_SUMMARY_MISSING')
    warn.mockRestore()
    database.close()
  })

  it('base 挂上 buildWorkRecord', () => {
    expect(marketOpenAnalysisHookContributions[0]?.base?.buildWorkRecord).toBe(buildSessionOpenWorkRecord)
  })
})

import { DatabaseSync } from 'node:sqlite'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { resetWorkRecordRuntimeForTests } from '@platform/agent-hall/runtime/records'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import { createRunLogRecorder } from './runLog'

const AT = '2026-12-26T02:00:00.000Z'
const TITLE_KEY = 'pages.intelligence.portal.dashboard.workLog.title.monkey.aiAction'
const BASE = 'pages.intelligence.portal.dashboard.workLog'

function resolve(key: string, params?: Readonly<Record<string, string | number>>): string {
  const table: Record<string, string> = {
    [`${BASE}.status.declined`]: '已拒收',
    [`${BASE}.status.failed`]: '失败',
    [`${BASE}.status.stopped`]: '已中止',
    [`${BASE}.status.skipped`]: '已跳过',
    [`${BASE}.hall.stream.line`]: '{title} · {result}',
    [`${BASE}.title.monkey.aiAction`]: '申猴 · 情报黑市 · 新闻分析'
  }
  const template = table[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, name: string) => (params[name] === undefined ? match : String(params[name])))
}

let database: DatabaseSync

beforeEach(() => {
  database = new DatabaseSync(':memory:')
  database.exec(`create table mi_analysis_runs (id text primary key, started_at text, queued_at text)`)
  database.prepare('insert into mi_analysis_runs (id, started_at, queued_at) values (?,?,?)').run('run-1', AT, AT)
  createWorkLogStoreCore(database)
  resetHallStreamForTests()
  configureHallStreamTextResolvers({
    productOrSentiment: (_language, key, params) => resolve(key, params),
    product: (_language, key, params) => resolve(key, params)
  })
})

afterEach(() => {
  resetHallStreamForTests()
  resetWorkRecordRuntimeForTests()
  database.close()
})

function recorder() {
  return createRunLogRecorder({
    database,
    workLogPoints: {
      runLogRowFor: () => ({
        actorKey: 'zodiac-monkey',
        workKey: 'run:run-1',
        titleKey: TITLE_KEY,
        moduleId: 'news-sentiment',
        detailRef: { runId: 'run-1' },
        startedAt: AT,
        queuedAt: AT,
        alreadyHasStatus: false
      })
    }
  })
}

function storedRow(): Record<string, unknown> {
  return database.prepare('select status, detail_ref_json, payload_json from agent_hall_work_log where work_key=? order by seq desc limit 1').get('run:run-1') as Record<string, unknown>
}

describe('runLog.finished：规则拒收落内部 stopped/skipped，不再写 failed', () => {
  it('事件过时：持久化 stopped；实时流水写已拒收 + 完整原因', () => {
    recorder().finished('run-1', 'failed', AT, 'analysis-event-stale', '不能：事件已过时效（2026-12-15 距今 4 天）')
    const row = storedRow()
    expect(row.status).toBe('stopped')
    expect(JSON.parse(String(row.detail_ref_json))).toMatchObject({
      runId: 'run-1', failureCode: 'analysis-event-stale'
    })
    const line = readHallLines().at(-1)!
    expect(line.text).toContain('已拒收')
    expect(line.text).toContain('事件已过时效，按规则不解读、也不推送（事件已过时效（2026-12-15 距今 4 天））。')
    expect(line.text).not.toContain('失败')
    expect(line.wrap).toBe(true)
  })

  it('有效低分：持久化 skipped；流水写已拒收 + 得分原因', () => {
    recorder().finished('run-1', 'failed', AT, 'analysis-news-score-below-threshold', 'score=7')
    expect(storedRow().status).toBe('skipped')
    const line = readHallLines().at(-1)!
    expect(line.text).toContain('已拒收')
    expect(line.text).toContain('得分 7')
    expect(line.text).not.toContain('失败')
  })

  it('真失败仍写 failed，流水仍写失败', () => {
    recorder().finished('run-1', 'failed', AT, 'analysis-provider-error', 'dsh-run-timeout')
    expect(storedRow().status).toBe('failed')
    const line = readHallLines().at(-1)!
    expect(line.text).toContain('失败')
    expect(line.text).not.toContain('已拒收')
    expect(line.wrap).toBeUndefined()
  })
})

import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import type { ScheduledJobDefinition } from '@platform/jobs'

import { INTELLIGENCE_DAILY_DIGEST_JOB } from '../jobs/jobIds'
import { registerNewsDailyDigestRuntime } from './newsDailyDigestWiring'

function fakeJobRuntime() {
  const schedules = new Map<string, ScheduledJobDefinition>()
  return {
    schedules,
    jobRuntime: {
      registerHandler: vi.fn(),
      setSchedule: (definition: ScheduledJobDefinition) => { schedules.set(definition.id, definition) },
      removeSchedule: (id: string) => { schedules.delete(id) }
    }
  }
}

describe('每日申猴情报摘要运行时接线', () => {
  it('建记录库、按读者时区注册 20:00 调度；dispose 移除调度', () => {
    const dir = mkdtempSync(join(tmpdir(), 'monkey-daily-digest-wiring-'))
    try {
      const { jobRuntime, schedules } = fakeJobRuntime()
      const handle = registerNewsDailyDigestRuntime({
        jobRuntime: jobRuntime as never,
        ports: {
          dataDir: dir,
          now: () => '2026-12-25T11:00:00.000Z', // 上海 19:00，不触发补跑
          getTimeZone: () => 'Asia/Shanghai',
          notifications: { submit: vi.fn() },
          readPorts: { get: () => undefined },
          log: vi.fn()
        } as never,
        self: () => undefined
      })
      expect(existsSync(join(dir, 'intelligence-monkey-daily-digest.sqlite'))).toBe(true)
      expect(schedules.get(INTELLIGENCE_DAILY_DIGEST_JOB)?.trigger).toMatchObject({
        kind: 'cron', expression: '0 20 * * *', timezone: 'Asia/Shanghai'
      })
      handle.dispose()
      expect(schedules.has(INTELLIGENCE_DAILY_DIGEST_JOB)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

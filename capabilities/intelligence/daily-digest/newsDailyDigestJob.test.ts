import { describe, expect, it, vi } from 'vitest'

import type { JobContext, JobHandler, ScheduledJobDefinition } from '@platform/jobs'

import { intelligenceCapabilityManifest } from '../capability.manifest'
import { INTELLIGENCE_NOTIFICATION_EVENT_IDS } from '../contracts/intelligenceIdentity'
import { EMPTY_NEWS_INTEREST_PROFILE } from '../contracts/newsInterestProfile'
import { INTELLIGENCE_DAILY_DIGEST_JOB } from '../jobs/jobIds'
import { intelligenceNotificationEvents } from '../notifications/events'
import { createNewsDailyDigestStore } from '../store/newsDailyDigestStore'
import { newsDailyDigestScheduleDefinition, registerNewsDailyDigestJob } from './newsDailyDigestJob'
import type { NewsDailyDigestSources } from './newsDailyDigestRunTypes'

function fakeJobRuntime() {
  const handlers = new Map<string, JobHandler>()
  const schedules = new Map<string, ScheduledJobDefinition>()
  return {
    handlers,
    schedules,
    jobRuntime: {
      registerHandler: (id: string, handler: JobHandler) => { handlers.set(id, handler) },
      setSchedule: (definition: ScheduledJobDefinition) => { schedules.set(definition.id, definition) },
      removeSchedule: (id: string) => { schedules.delete(id) }
    }
  }
}

function setup(now: () => string, timeZone: () => string) {
  const store = createNewsDailyDigestStore(':memory:')
  const log = vi.fn()
  const sources: NewsDailyDigestSources = {
    now,
    getTimeZone: timeZone,
    readJudgedNews: () => [],
    readMaterials: () => undefined,
    sentimentOf: () => undefined,
    readWorthyTopics: () => ({ state: 'empty', cause: 'not-captured' }),
    listLeadJudgments: () => [],
    handoffLeadOf: () => undefined,
    isBloggerPostKeep: () => true,
    readInterestProfile: () => EMPTY_NEWS_INTEREST_PROFILE,
    readBriefingListedNews: async () => ({ state: 'none', date: '2026-12-25', readAt: now() }),
    store,
    log
  }
  return { store, log, sources }
}

const context = (log = vi.fn(async () => undefined)): JobContext => ({
  jobRunId: 'run-1',
  signal: new AbortController().signal,
  log,
  progress: async () => undefined
})

describe('每日申猴情报摘要 job', () => {
  it('声明与调度：manifest 有本 job；每天 20:00 读者时区、内部维护作业', () => {
    expect(intelligenceCapabilityManifest.jobs?.some((job) => job.id === INTELLIGENCE_DAILY_DIGEST_JOB)).toBe(true)
    expect(INTELLIGENCE_DAILY_DIGEST_JOB).toBe('market-intelligence.sendMonkeyDailyDigest')
    const definition = newsDailyDigestScheduleDefinition('Asia/Shanghai')
    expect(definition).toMatchObject({
      id: INTELLIGENCE_DAILY_DIGEST_JOB,
      owner: 'capability',
      capabilityId: 'intelligence',
      handlerId: INTELLIGENCE_DAILY_DIGEST_JOB,
      audience: 'internal',
      trigger: { kind: 'cron', expression: '0 20 * * *', timezone: 'Asia/Shanghai' },
      payload: {}
    })
  })

  it('handler 到点跑一期并写日志（无内容记 skipped）', async () => {
    const { handlers, jobRuntime } = fakeJobRuntime()
    let now = '2026-12-25T11:00:00.000Z' // 注册时 19:00，不触发补跑
    const { store, sources } = setup(() => now, () => 'Asia/Shanghai')
    registerNewsDailyDigestJob(jobRuntime, { sources })
    expect(store.list()).toEqual([])
    now = '2026-12-25T12:00:00.000Z' // 20:00 定时触发
    const log = vi.fn(async () => undefined)
    await handlers.get(INTELLIGENCE_DAILY_DIGEST_JOB)!({}, context(log))
    expect(store.get('2026-12-25', 'Asia/Shanghai')).toMatchObject({ state: 'skipped', reasonCode: 'no-content' })
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ level: 'info', message: expect.stringContaining('skipped') }))
  })

  it('错过只补最新一期：本地未到 20:00 不补；过了 20:00 补今天一次；不补过去日期', async () => {
    const before = fakeJobRuntime()
    const beforeState = setup(() => '2026-12-25T11:00:00.000Z', () => 'Asia/Shanghai') // 19:00
    registerNewsDailyDigestJob(before.jobRuntime, { sources: beforeState.sources })
    await Promise.resolve()
    expect(beforeState.store.list()).toEqual([])

    const after = fakeJobRuntime()
    const afterState = setup(() => '2026-12-25T12:30:00.000Z', () => 'Asia/Shanghai') // 20:30
    registerNewsDailyDigestJob(after.jobRuntime, { sources: afterState.sources })
    await vi.waitFor(() => {
      expect(afterState.store.get('2026-12-25', 'Asia/Shanghai')).toBeDefined()
    })

    const nextMorning = fakeJobRuntime()
    const nextState = setup(() => '2026-12-26T02:00:00.000Z', () => 'Asia/Shanghai') // 12-26 10:00
    registerNewsDailyDigestJob(nextMorning.jobRuntime, { sources: nextState.sources })
    await Promise.resolve()
    expect(nextState.store.list()).toEqual([])
  })

  it('切时区重排调度，并在新时区当天未发过时补一次', async () => {
    const { jobRuntime, schedules } = fakeJobRuntime()
    let zone = 'America/New_York'
    let listeners: Array<(change: Readonly<{ changedKeys: readonly string[] }>) => void> = []
    const { store, sources } = setup(() => '2026-12-25T12:00:00.000Z', () => zone) // NY 07:00 / 上海 20:00
    registerNewsDailyDigestJob(jobRuntime, {
      sources,
      onSettingsCommitted: (listener) => {
        listeners.push(listener)
        return () => { listeners = listeners.filter((entry) => entry !== listener) }
      }
    })
    expect(schedules.get(INTELLIGENCE_DAILY_DIGEST_JOB)?.trigger).toMatchObject({ timezone: 'America/New_York' })
    expect(store.list()).toEqual([])

    zone = 'Asia/Shanghai'
    for (const listener of listeners) listener({ changedKeys: ['timeZone'] })
    expect(schedules.get(INTELLIGENCE_DAILY_DIGEST_JOB)?.trigger).toMatchObject({ timezone: 'Asia/Shanghai' })
    await vi.waitFor(() => {
      expect(store.get('2026-12-25', 'Asia/Shanghai')).toBeDefined()
    })
  })

  it('dispose：移除调度并退订设置监听', () => {
    const { jobRuntime, schedules } = fakeJobRuntime()
    let listeners = 0
    const { sources } = setup(() => '2026-12-25T11:00:00.000Z', () => 'Asia/Shanghai')
    const handle = registerNewsDailyDigestJob(jobRuntime, {
      sources,
      onSettingsCommitted: () => {
        listeners += 1
        return () => { listeners -= 1 }
      }
    })
    expect(schedules.has(INTELLIGENCE_DAILY_DIGEST_JOB)).toBe(true)
    expect(listeners).toBe(1)
    handle.dispose()
    expect(schedules.has(INTELLIGENCE_DAILY_DIGEST_JOB)).toBe(false)
    expect(listeners).toBe(0)
  })
})

describe('每日申猴情报摘要通知事件声明', () => {
  it('能力侧声明与 PRD §3.4 一致（中心恒在，申请侧只申请 channel）', () => {
    expect(INTELLIGENCE_NOTIFICATION_EVENT_IDS.monkeyDailyDigest).toBe('market-intelligence.monkey.daily-digest')
    const event = intelligenceNotificationEvents.find((entry) => entry.id === 'market-intelligence.monkey.daily-digest')
    expect(event).toMatchObject({
      category: 'reminder',
      bodyKey: 'notification.event.market-intelligence.monkey.daily-digest.body',
      titleKey: 'notification.event.market-intelligence.monkey.daily-digest.title',
      reasonKey: 'notification.event.market-intelligence.monkey.daily-digest.reason',
      requiresUserAction: false,
      dedupeKeyTemplate: 'monkey-daily-digest:{localDate}',
      dedupeUnit: 'occurrence',
      requestedBypassQuietHours: false,
      requestedDisruptionLevels: ['channel']
    })
  })
})

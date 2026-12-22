import { describe, expect, it, vi } from 'vitest'

import type { JobRunRecord } from '../../jobs/contracts/jobTypes'
import type { NotificationSubmitRequest } from '../contracts/notificationContracts'
import { createTaskFailureNotifier } from './taskFailureNotifier'

function run(overrides: Partial<JobRunRecord> = {}): JobRunRecord {
  return {
    id: 'run-1',
    definitionId: 'definition-1',
    handlerId: 'handler-1',
    owner: 'platform',
    // 故意用「标识」而不是人话：生产代码不许把它当标题用。
    title: 'Collect 央行',
    status: 'failed',
    trigger: { kind: 'manual' },
    payload: {},
    attempt: 2,
    maxAttempts: 2,
    createdAt: '2026-11-02T01:00:00.000Z',
    startedAt: '2026-11-02T01:00:01.000Z',
    completedAt: '2026-11-02T01:00:05.000Z',
    lastError: 'upstream returned 503',
    logs: [],
    ...overrides
  }
}

const SNAPSHOT = { 'zh-CN': '央行利率决议采集', 'en-US': 'Central bank rate decision' }

function notifier(overrides: {
  taskNameSnapshot?: (input: { definitionId: string }) =>
    { 'zh-CN': string; 'en-US': string } | undefined
} = {}) {
  const submit = vi.fn<(request: NotificationSubmitRequest) => Promise<unknown>>(async () => undefined)
  const notify = createTaskFailureNotifier({
    submit,
    taskNameSnapshot: overrides.taskNameSnapshot ?? (() => SNAPSHOT),
    dayToken: (instant) => instant.slice(0, 10)
  })
  return { submit, notify }
}

describe('task failure notifier', () => {
  it('submits one notification when the task actually failed, with the readable task name', async () => {
    const { submit, notify } = notifier()
    await notify({ run: run(), cause: 'executed' })

    expect(submit).toHaveBeenCalledTimes(1)
    const request = submit.mock.calls[0]?.[0] as NotificationSubmitRequest
    // 契约 §3.2：事件 id、参数、去重变量；标题/正文键在 P1 声明里，不在这里。
    expect(request.eventTypeId).toBe('platform.job.failed-terminal')
    expect(request.producerId).toBe('handler-1')
    expect(request.dedupeVars).toEqual({
      builder: 'template',
      vars: { jobKey: 'handler:handler-1', date: '2026-11-02' }
    })
    // 句子在源头拼好（契约 v2.56）：两种语言各一份，记录里**不再挂文案键与参数**。
    expect(request.rendered?.['zh-CN']).toEqual({
      title: '任务失败：央行利率决议采集',
      body: '这一次没有跑完。',
      reason: '这个任务不会再自动重试。'
    })
    expect(request.rendered?.['en-US']?.title).toBe('Task failed: Central bank rate decision')
    expect(request).not.toHaveProperty('titleParams')
    expect(request).not.toHaveProperty('titleKey')
    // 不是 run.title：那是任务标识（`Collect 央行`），不是给人看的标题。
    expect(JSON.stringify(request)).not.toContain('Collect 央行')
    expect(request.actions).toHaveLength(1)
    expect(request.deeplink).toMatchObject({ entityType: 'job-definition', entityId: 'definition-1' })
    expect(request.occurredAt).toBe('2026-11-02T01:00:05.000Z')
  })

  it('treats one-shot runs of the same handler and source as one task, whatever their definition id', async () => {
    // 一次性作业每次注册的 definitionId 都不同；按 id 去重会让同一件事每次单独通知（读者被刷）。
    const { submit, notify } = notifier()
    await notify({
      run: run({
        definitionId: 'sample-product.handler:global:1794052912321:jg9wly',
        payload: { sourceId: 'sample-source' }
      }),
      cause: 'executed'
    })
    await notify({
      run: run({
        id: 'run-2',
        definitionId: 'sample-product.handler:global:1794052955999:abcd12',
        payload: { sourceId: 'sample-source' }
      }),
      cause: 'executed'
    })

    const first = submit.mock.calls[0]?.[0] as NotificationSubmitRequest
    const second = submit.mock.calls[1]?.[0] as NotificationSubmitRequest
    expect(first.dedupeVars).toEqual(second.dedupeVars)
    expect(JSON.stringify(first.dedupeVars)).toContain('handler:handler-1:sample-source')
  })

  it('stays silent when the run succeeded: a quiet day produces nothing', async () => {
    const { submit, notify } = notifier()
    await notify({ run: run({ status: 'completed', lastError: undefined }), cause: 'executed' })
    expect(submit).not.toHaveBeenCalled()
  })

  it('stays silent for runs that never started or were recovered from a previous process', async () => {
    const { submit, notify } = notifier()
    await notify({ run: run(), cause: 'rejected' })
    await notify({ run: run(), cause: 'recovered' })
    expect(submit).not.toHaveBeenCalled()
  })

  it('stays silent when no readable task name exists, rather than falling back to the identifier', async () => {
    const { submit, notify } = notifier({ taskNameSnapshot: () => undefined })
    await notify({ run: run(), cause: 'executed' })
    expect(submit).not.toHaveBeenCalled()
  })

  it('keeps the raw error out of the notification: no internal codes, no stack traces (requirement §4)', async () => {
    const { submit, notify } = notifier()
    await notify({ run: run({ lastError: `upstream returned 503 ${'x'.repeat(500)}` }), cause: 'executed' })
    const request = submit.mock.calls[0]?.[0] as NotificationSubmitRequest
    // 正文里没有 {reason} 这一格：原始错误只留在运行日志，不进记录也不进推送。
    expect(request.rendered?.['zh-CN']?.body).toBe('这一次没有跑完。')
    expect(request.reasonParams).toBeUndefined()
    expect(JSON.stringify(request)).not.toContain('503')
    expect(JSON.stringify(request)).not.toContain('x'.repeat(200))
  })

  it('uses the handler id as producerId and lands on platform task automation, not a product page', async () => {
    const { submit, notify } = notifier()
    await notify({ run: run({ owner: 'capability', capabilityId: 'sample-capability' }), cause: 'executed' })
    const request = submit.mock.calls[0]?.[0] as NotificationSubmitRequest
    // 让渡表是 manifest 里的静态表：definitionId 天天新一期就 claim 不上，handler 才稳定。
    expect(request.producerId).toBe('handler-1')
    expect(request.producerId).not.toBe('definition-1')
    expect(request.deeplink).toMatchObject({
      scope: 'platform',
      settingsSectionId: 'task-automation',
      entityType: 'job-definition',
      entityId: 'definition-1'
    })
    expect(request.deeplink).not.toHaveProperty('productId')
  })
})

/**
 * 「群里上报结束」的守卫（用户 2026-12-14：结束由群里判、由它上报，不等发布回执）。
 *
 * 判据：①上报了 → 按它收口（来源 reported）；②没上报 → 业务自动判（来源 auto）。
 */
import { afterEach, describe, expect, it } from 'vitest'

import type { GroupTaskRun } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRuntime'
import {
  forgetReportedFinishesForTest,
  reportGroupTaskFinished,
  reportedFinishOf
} from '@platform/desktop/main/bypassEmbed/bypassEmbedPostGenerationFinishReports'
import { finishOf } from './postGenerationFinish'

const run = (workKey: string) => ({
  workKey,
  workflow: { workKeyPrefix: 'postgen', name: 'x', members: [], goal: '' },
  roomId: 'room-1',
  roomName: 'x',
  steps: [],
  ok: false,
  detail: '进行中',
  seconds: 10,
  nudges: 0,
  redos: 0,
  stuckAt: null
}) as unknown as GroupTaskRun

const material = { itemId: '', title: '某标题', body: '正文内容', publishedAt: '' }

const input = (workKey: string, logs: string[]) => ({
  run: run(workKey),
  final: { status: 'failed' as const, summary: '自动判的结论' },
  settled: undefined,
  hasReceipt: false,
  material,
  log: (_level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => { logs.push(`${event}:${String(fields?.source)}`) }
})

afterEach(() => { forgetReportedFinishesForTest() })

describe('收口：先认上报，再走兜底', () => {
  it('群里上报 succeeded → 立刻按成功收口，来源记 reported（不等发布回执）', () => {
    const logs: string[] = []
    expect(reportGroupTaskFinished('postgen:A', { status: 'succeeded', detail: '稿已定稿，已发频道' })).toBe(true)
    const finish = finishOf(input('postgen:A', logs))
    expect(finish).toMatchObject({ status: 'succeeded', detail: '稿已定稿，已发频道' })
    expect(logs).toContain('post-generation-reported-finished:reported')
  })

  it('上报了 failed → 按失败收口，结论用上报那句（不是自动判的）', () => {
    reportGroupTaskFinished('postgen:B', { status: 'failed', detail: '发布失败：通道拒收' })
    const finish = finishOf(input('postgen:B', []))
    expect(finish).toMatchObject({ status: 'failed', detail: '发布失败：通道拒收' })
  })

  it('没上报 → 走业务兜底，来源记 auto（这是兜底，不是主路径）', () => {
    const logs: string[] = []
    const finish = finishOf({ ...input('postgen:C', logs), settled: { settled: true } })
    expect(finish).toMatchObject({ status: 'failed', detail: '自动判的结论' })
    expect(logs).toContain('post-generation-reported-finished:auto')
  })

  it('重复上报只认第一次（结论不被改写）', () => {
    expect(reportGroupTaskFinished('postgen:D', { status: 'succeeded', detail: '第一次' })).toBe(true)
    expect(reportGroupTaskFinished('postgen:D', { status: 'failed', detail: '第二次' })).toBe(false)
    expect(reportedFinishOf('postgen:D')).toMatchObject({ status: 'succeeded', detail: '第一次' })
  })
})

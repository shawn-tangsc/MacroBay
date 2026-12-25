/**
 * 「群里上报结束」的守卫（用户 2026-12-14：结束由群里判、由它上报，不等发布回执）。
 *
 * 判据：①上报了 → 按它收口（来源 reported）；②没上报 → 业务自动判（来源 auto）。
 */
import { afterEach, describe, expect, it } from 'vitest'

import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import {
  forgetReportedFinishesForTest,
  reportGroupTaskFinished,
  reportedFinishOf
} from '@platform/ai/agent/capabilities/postGeneration'
import { finishOf } from '@capabilities/we-media'

const run = (workKey: string, steps: GroupTaskRun['steps'] = []) => ({
  workKey,
  workflow: { workKeyPrefix: 'postgen', name: 'x', members: [], goal: '' },
  roomId: 'room-1',
  roomName: 'x',
  steps,
  ok: false,
  detail: '进行中',
  seconds: 10,
  nudges: 0,
  redos: 0,
  stuckAt: null
}) as unknown as GroupTaskRun

/** 记录里已有成稿（标题那一步在前、正文在后，与生产同形）：上报与「记录里的旧稿」才比得出先后。 */
const withDraft = (workKey: string) => run(workKey, [
  { at: '2026-12-14T11:00:00.000Z', actor: '墨鳞 · 观点评论', name: '标题', data: '【标题】\n记录里的旧稿标题', ms: 1, index: 9 },
  { at: '2026-12-14T11:00:01.000Z', actor: '墨鳞 · 观点评论', name: '正文', data: '【正文】\n记录里的旧稿正文。', ms: 1, index: 7 }
] as GroupTaskRun['steps'])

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
  it('群里上报 succeeded 且记录里已有成稿 → 立刻按成功收口，来源记 reported（不等发布回执）', () => {
    const logs: string[] = []
    expect(reportGroupTaskFinished('postgen:A', { status: 'succeeded', detail: '稿已定稿，已发频道' })).toBe(true)
    const finish = finishOf({ ...input('postgen:A', logs), run: withDraft('postgen:A') })
    expect(finish).toMatchObject({ status: 'succeeded', detail: '稿已定稿，已发频道' })
    expect(finish?.push).toMatchObject({ title: '记录里的旧稿标题' })
    expect(logs).toContain('post-generation-reported-finished:reported')
  })

  it('上报 succeeded 但记录里没有成稿 → 按失败收口，不推一条空稿（用户 2026-12-14 口径）', () => {
    const logs: string[] = []
    expect(reportGroupTaskFinished('postgen:A2', { status: 'succeeded', detail: '稿已定稿' })).toBe(true)
    const finish = finishOf(input('postgen:A2', logs))
    expect(finish).toMatchObject({ status: 'failed', detail: '上报成功但没有成稿' })
    expect(finish?.push).toMatchObject({ body: '上报成功但没有成稿' })
    // 2026-12-15 口径：没有定稿标题就不印标题，**不拿素材/新闻原标题顶**（与 0ee0bfde8 同口径）。
    expect(finish?.push?.title).toBe('')
    expect(finish?.push?.title).not.toBe(material.title)
  })

  it('已发布（回执/发布结局）时上报 succeeded 但记录无成稿 → 仍按成功收口，不推失败通知', () => {
    const logs: string[] = []
    reportGroupTaskFinished('postgen:P1', { status: 'succeeded', detail: '稿已定稿，已发频道' })
    const finish = finishOf({ ...input('postgen:P1', logs), hasReceipt: true })
    expect(finish).toMatchObject({ status: 'succeeded', detail: '稿已定稿，已发频道' })
    expect(finish?.push).toBeUndefined()
    expect(JSON.stringify(finish)).not.toContain('上报成功但没有成稿')
  })

  it('已发布时即使上报 failed 也按成功收口（已发布单绝不判失败、不推失败通知）', () => {
    const logs: string[] = []
    reportGroupTaskFinished('postgen:P2', { status: 'failed', detail: '上报失败' })
    const finish = finishOf({ ...input('postgen:P2', logs), hasReceipt: true })
    expect(finish).toMatchObject({ status: 'succeeded' })
    expect(finish?.push).toBeUndefined()
    expect(JSON.stringify(finish)).not.toContain('上报成功但没有成稿')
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

  it('上报方给了成品（小道童自己总结的）→ 按它发，不退回记录里的旧稿', () => {
    const logs: string[] = []
    const title = '醒醒吧，六年没动的 3,901 枚只是换了地址'
    const body = '<稿> 北京时间 12 月 14 日 6:27，一个休眠了六年多的钱包把 3,901 枚 $BTC 挪进新地址。'
    reportGroupTaskFinished('postgen:E', { status: 'succeeded', detail: '完', post: { title, body } })
    const finish = finishOf({ ...input('postgen:E', logs), run: withDraft('postgen:E') })
    expect(finish?.push).toEqual({ title, body })
    expect(logs.join(',')).toContain('post-generation-reported-finished:reported')
  })

  it('重复上报只认第一次（结论不被改写）', () => {
    expect(reportGroupTaskFinished('postgen:D', { status: 'succeeded', detail: '第一次' })).toBe(true)
    expect(reportGroupTaskFinished('postgen:D', { status: 'failed', detail: '第二次' })).toBe(false)
    expect(reportedFinishOf('postgen:D')).toMatchObject({ status: 'succeeded', detail: '第一次' })
  })
})

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import type { GroupTaskFinish, GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { forgetReportedFinishesForTest, reportGroupTaskFinished } from '@platform/ai/agent/capabilities/postGeneration'
import { forgetPostDeliveryOnceForTest, setPersistedPostPublishedLookup } from '@platform/channels/channelPostDeliveryOnce'
import {
  publishChannelPostCore, setPublishChannelPostPorts, setPublishChannelPostRecordHook
} from '@platform/channels/publishChannelPostCore'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'
import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { createReportFinishedTool } from '@platform/desktop/main/mcp/tools/reportFinishedTool'

import {
  finishOf,
  goalOf,
  publishAtFinishOf,
  publishFinalAtRunEndOf,
  settleFinishPushOf,
  toBoardState,
  writeBackPublishedPost,
  wirePostBoard,
  type PostGenerationMaterial
} from '@capabilities/we-media'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { FINAL_REVIEW_DELIVERABLE_TEXT } from './postGenerationOriginSteps'

/**
 * §9.15 发布收口：主路径先发布再上报、收口兜底发布、失败也写回（不假成功）。
 * 判据只看流程状态与形状（finalReadyOf），不读内容。
 */
const TITLE = '算力新高不是利好，是成本线在抬'
const BODY = `【正文】\n${'正'.repeat(220)}`
const material: PostGenerationMaterial = { itemId: '', title: '某新闻标题', body: '素材正文', publishedAt: '' }

const stepOf = (index: number, name: string, data: string, fields?: Record<string, unknown>) => ({
  at: '2026-12-25T00:00:00.000Z', actor: '巳蛇 · 新闻编辑部', name, data, ms: 1, index,
  ...(fields === undefined ? {} : { fields })
})

const stepsOf = (input?: Readonly<{ finalReview?: string; withFields?: boolean }>): GroupTaskRun['steps'] => {
  const withFields = input?.withFields ?? true
  return [
    stepOf(0, '初判', '初判：能，能写'),
    stepOf(1, '素材单', '素材单：事实句'),
    stepOf(2, '三候选', '三候选：一'),
    stepOf(3, '选观点', '选观点：选第 1 条'),
    stepOf(4, '开工卡', '开工卡：素材'),
    stepOf(5, '逻辑大纲', '逻辑大纲：① 判断'),
    stepOf(6, '正文', BODY, withFields ? { 正文: '正'.repeat(220) } : undefined),
    stepOf(7, '标题', `【标题】${TITLE}`, withFields ? { title: TITLE } : undefined),
    stepOf(8, '终审', input?.finalReview ?? '结论：过\n理由：对错齐')
  ] as unknown as GroupTaskRun['steps']
}

const runOf = (workKey: string, steps: GroupTaskRun['steps'] = stepsOf()): GroupTaskRun => ({
  workKey,
  workflow: { workKeyPrefix: 'postgen', name: 'x', members: [], goal: '' },
  roomId: 'room-1', roomName: 'x', steps, ok: true, detail: '通过', seconds: 10,
  nudges: 0, redos: 0, stuckAt: null
}) as unknown as GroupTaskRun

const finishOfSucceeded = (): GroupTaskFinish => ({
  status: 'succeeded', detail: `本单完成：${TITLE}`, push: { title: TITLE, body: BODY }
})

const dirs: string[] = []
afterEach(() => {
  forgetPostDeliveryOnceForTest()
  forgetReportedFinishesForTest()
  setPublishChannelPostPorts(null as never)
  setPublishChannelPostRecordHook(null)
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const portsReturning = (status: 'sent' | 'failed' | 'no-channel' | 'unconfirmed', deliveries: string[]) => ({
  deliver: async ({ text }: { text: string }) => { deliveries.push(text); return { status, at: 1_000 } }
})

describe('收口兜底发布（publishAtFinishOf）', () => {
  it('收口结论 succeeded、稿齐、未发布 → 用最终快照的标题/正文调同一发布核心，发一次', async () => {
    const deliveries: string[] = []
    setPublishChannelPostPorts(portsReturning('sent', deliveries))
    const finish = finishOfSucceeded()
    const result = await publishAtFinishOf({ finish, run: runOf('postgen:auto@t') })
    expect(result.status).toBe('succeeded')
    expect(deliveries).toHaveLength(1)
    expect(deliveries[0]).toBe(`${TITLE}\n\n${'正'.repeat(220)}`)
  })

  it('§9.23 已持久发布时即使成稿判据为假也不兜底发布、不改判 failed', async () => {
    const deliveries: string[] = []
    setPublishChannelPostPorts(portsReturning('sent', deliveries))
    setPersistedPostPublishedLookup(() => ({ status: 'sent' as const }))
    const run = runOf('postgen:published-bad@t', stepsOf({ finalReview: '还没审' }))
    const finish = finishOfSucceeded()
    const result = await publishAtFinishOf({ finish, run })
    expect(result.status).toBe('succeeded')
    expect(deliveries).toHaveLength(0)
  })

  it('巳蛇已经显式发布过 → 兜底跳过，不重发', async () => {
    const deliveries: string[] = []
    setPublishChannelPostPorts(portsReturning('sent', deliveries))
    const run = runOf('postgen:explicit@t')
    await publishChannelPostCore({ requestKey: run.workKey, text: `${TITLE}\n\n${'正'.repeat(220)}` })
    const finish = finishOfSucceeded()
    const result = await publishAtFinishOf({ finish, run })
    expect(result.status).toBe('succeeded')
    expect(deliveries).toHaveLength(1)
  })

  it('发布失败 → 同一 finish 对象改判 failed，detail 写「没发出去：<原因>」（不标已发）', async () => {
    const deliveries: string[] = []
    setPublishChannelPostPorts(portsReturning('failed', deliveries))
    const finish = finishOfSucceeded()
    const result = await publishAtFinishOf({ finish, run: runOf('postgen:failed@t') })
    expect(result).toMatchObject({ status: 'failed', detail: '没发出去：通道没发出去' })
    expect(finish.status).toBe('failed')
    expect(finish.detail).toBe('没发出去：通道没发出去')
  })

  it('§9.31/§9.32 标题棒只交计划话、终审未交 → 收口不发布、改判 failed（不写「审标题没等到…发出」）', async () => {
    const deliveries: string[] = []
    setPublishChannelPostPorts(portsReturning('sent', deliveries))
    const handoff = '收到，这一棒交【标题】：我会先按正文拟出三个候选，核对每个候选的汉字数，再选出最终两条标题。'
    const steps = stepsOf().filter((step) => step.name !== '终审').map((step) => ({ ...step })) as unknown as Array<Record<string, unknown>>
    const title = steps.find((step) => step.name === '标题')!
    title.data = handoff
    title.fields = { title: handoff }
    const finish = finishOfSucceeded()
    const result = await publishAtFinishOf({ finish, run: runOf('postgen:handoff-title@t', steps as never) })
    expect(result.status).toBe('failed')
    expect(result.detail).toContain('没发出去：')
    expect(result.detail).not.toContain('审标题没等到，稿已按已通过的正文与标题发出')
    expect(deliveries).toHaveLength(0)
    expect(finish.status).toBe('failed')
  })

  it('§9.31/§9.32 终审未交 / 未过 → 自动收口不发布（已有有效标题也不绕过终审）', async () => {
    const deliveries: string[] = []
    setPublishChannelPostPorts(portsReturning('sent', deliveries))
    const noReview = stepsOf().filter((step) => step.name !== '终审')
    const r1 = await publishAtFinishOf({ finish: finishOfSucceeded(), run: runOf('postgen:no-title-review@t', noReview as never) })
    expect(r1.status).toBe('failed')
    expect(deliveries).toHaveLength(0)
    const rejected = stepsOf({ finalReview: '结论：不过：改标题' }).map((step) => ({ ...step })) as unknown as Array<Record<string, unknown>>
    const r2 = await publishAtFinishOf({ finish: finishOfSucceeded(), run: runOf('postgen:title-review-reject@t', rejected as never) })
    expect(r2.status).toBe('failed')
    expect(deliveries).toHaveLength(0)
  })

  it('无通道 → failed，detail 用读者看得懂的话（不带内部码）', async () => {
    const deliveries: string[] = []
    setPublishChannelPostPorts(portsReturning('no-channel', deliveries))
    const result = await publishAtFinishOf({ finish: finishOfSucceeded(), run: runOf('postgen:nochannel@t') })
    expect(result).toMatchObject({ status: 'failed', detail: '没发出去：没有启用的通道' })
  })

  it('终审判不发 → 成功收口不发布（不改判 failed、不标已发）', async () => {
    const deliveries: string[] = []
    setPublishChannelPostPorts(portsReturning('sent', deliveries))
    const finish = finishOfSucceeded()
    const result = await publishAtFinishOf({ finish, run: runOf('postgen:reject@t', stepsOf({ finalReview: '结论：不发' })) })
    expect(result.status).toBe('succeeded')
    expect(finish.status).toBe('succeeded')
    expect(deliveries).toHaveLength(0)
  })

  it('稿未齐仍报 succeeded → 改判 failed，不发布、不标已发', async () => {
    const deliveries: string[] = []
    setPublishChannelPostPorts(portsReturning('sent', deliveries))
    const steps = stepsOf().filter((step) => step.index !== 6) as GroupTaskRun['steps']
    const result = await publishAtFinishOf({ finish: finishOfSucceeded(), run: runOf('postgen:incomplete@t', steps) })
    expect(result).toMatchObject({ status: 'failed', detail: '没发出去：没有可发布的成稿' })
    expect(deliveries).toHaveLength(0)
  })

  it('驳回 / 失败 → 不发布且保持原结论', async () => {
    const deliveries: string[] = []
    setPublishChannelPostPorts(portsReturning('sent', deliveries))
    await publishAtFinishOf({ finish: { ...finishOfSucceeded(), status: 'failed' }, run: runOf('postgen:fail@t') })
    await publishAtFinishOf({ finish: { ...finishOfSucceeded(), status: 'refused' }, run: runOf('postgen:refused@t') })
    expect(deliveries).toHaveLength(0)
  })

  it('旧记录（没有结构化字段）仍从原文取标题/正文发布', async () => {
    const deliveries: string[] = []
    setPublishChannelPostPorts(portsReturning('sent', deliveries))
    const result = await publishAtFinishOf({ finish: finishOfSucceeded(), run: runOf('postgen:legacy@t', stepsOf({ withFields: false })) })
    expect(result.status).toBe('succeeded')
    expect(deliveries).toHaveLength(1)
    expect(deliveries[0]).toContain(TITLE)
    expect(deliveries[0]).toContain('正'.repeat(200))
  })

  it('publishFinalAtRunEndOf：complete 路径同样改判 failed', async () => {
    const deliveries: string[] = []
    setPublishChannelPostPorts(portsReturning('failed', deliveries))
    const final = await publishFinalAtRunEndOf({ final: { status: 'succeeded', summary: '通过' }, run: runOf('postgen:end@t') })
    expect(final).toEqual({ status: 'failed', summary: '没发出去：通道没发出去' })
  })

  it('publishFinalAtRunEndOf：succeeded 但未定稿 → failed（没有可发布的成稿），不发布', async () => {
    const deliveries: string[] = []
    setPublishChannelPostPorts(portsReturning('sent', deliveries))
    const final = await publishFinalAtRunEndOf({
      final: { status: 'succeeded', summary: '审稿判不发，没有推稿' },
      run: runOf('postgen:notready@t', stepsOf({ finalReview: '结论：' }))
    })
    expect(final).toEqual({ status: 'failed', summary: '没发出去：没有可发布的成稿' })
    expect(deliveries).toHaveLength(0)
  })
})

/** 真实发帖库 + recordHook：验证 board 版本、attempt 与两列口径。 */
const wireBoard = (): { dataDir: string; path: string; open: (workKey: string) => void; read: () => DatabaseSync } => {
  const dataDir = mkdtempSync(join(tmpdir(), 'we-media-publish-'))
  dirs.push(dataDir)
  const db = new DatabaseSync(':memory:')
  const workLog = createWorkLogStoreCore(db)
  wirePostBoard({ workLog, dataDir })
  const path = join(dataDir, 'publish-board.sqlite')
  const open = (workKey: string): void => {
    createPublishBoardStore(openSqliteDatabase(path), () => 1_000).openPost({ id: workKey, at: 1_000 })
  }
  const read = (): DatabaseSync => openSqliteDatabase(path)
  return { dataDir, path, open, read }
}

const boardStateOf = (db: DatabaseSync, workKey: string): string =>
  (db.prepare('select state from publish_post where id = ?').get(workKey) as { state: string }).state

const attemptsOf = (db: DatabaseSync, workKey: string): Array<{ result: string; failure_code: string | null }> =>
  db.prepare('select result, failure_code from publish_delivery_attempt where post_id = ? order by attempt_no').all(workKey) as never

describe('收口发布写回发帖库（§9.15）', () => {
  it('report_finished succeeded 未显式发布 → 收口兜底发布一次、board published、结束通知不重复', async () => {
    const { open, read } = wireBoard()
    const workKey = 'postgen:reported@t'
    open(workKey)
    reportGroupTaskFinished(workKey, { status: 'succeeded', detail: `本单完成：${TITLE}` })
    const run = runOf(workKey)
    const finish = finishOf({ run, final: { status: 'succeeded', summary: 'x' }, settled: { settled: true }, hasReceipt: false, material })
    expect(finish?.status).toBe('succeeded')
    const deliveries: string[] = []
    setPublishChannelPostPorts(portsReturning('sent', deliveries))
    const pushed: unknown[] = []
    const settled = await settleFinishPushOf({
      finish: finish!, run, material,
      push: async (draft) => { pushed.push(draft) }
    })
    expect(settled.finish.status).toBe('succeeded')
    expect(deliveries).toHaveLength(1)
    expect(pushed).toHaveLength(0)
    expect(settled.pushState).toMatchObject({ state: 'sent', reason: 'already-published' })
    const board = read()
    expect(boardStateOf(board, workKey)).toBe('published')
    expect(toBoardState(boardStateOf(board, workKey) as never)).toBe('published')
    const version = board.prepare('select title, body_text from publish_post_version where post_id = ? and version = 1').get(workKey) as { title: string; body_text: string }
    expect(version.title).toBe(TITLE)
    expect(version.body_text).toBe('正'.repeat(220))
    expect(attemptsOf(board, workKey)).toEqual([{ result: 'sent', failure_code: null }])
  })

  it('发布失败 → 终态 failed + detail 原因 + board 版本已填/attempt failed/discarded + 读者失败通知', async () => {
    const { open, read } = wireBoard()
    const workKey = 'postgen:failed@t'
    open(workKey)
    const deliveries: string[] = []
    const order: string[] = []
    setPublishChannelPostPorts({
      deliver: async ({ text }: { text: string }) => {
        order.push('publish')
        deliveries.push(text)
        return { status: 'failed' as const, at: 1_000 }
      }
    })
    const pushed: Array<{ rendered?: Record<string, { body?: string }> }> = []
    const settled = await settleFinishPushOf({
      finish: finishOfSucceeded(), run: runOf(workKey), material,
      push: async (draft) => { order.push('notify'); pushed.push(draft as never) }
    })
    expect(settled.finish).toMatchObject({ status: 'failed', detail: '没发出去：通道没发出去' })
    // 兜底发布在结束通知之前：先尝试发布，再把失败原因推给读者。
    expect(order).toEqual(['publish', 'notify'])
    expect(pushed).toHaveLength(1)
    expect(String(pushed[0]!.rendered?.['zh-CN']?.body)).toContain('没发出去：通道没发出去')
    const board = read()
    // 不标已发、不在两列显示（discarded → not-published）；稿与失败尝试都保留。
    expect(boardStateOf(board, workKey)).toBe('discarded')
    expect(toBoardState(boardStateOf(board, workKey) as never)).toBe('not-published')
    const version = board.prepare('select title, body_text from publish_post_version where post_id = ? and version = 1').get(workKey) as { title: string; body_text: string }
    expect(version.title).toBe(TITLE)
    expect(version.body_text).toBe('正'.repeat(220))
    expect(attemptsOf(board, workKey)).toEqual([{ result: 'failed', failure_code: 'failed' }])
  })
})

describe('§9.15/§9.32 同步：开场词 / 终审交付要求 / 技能 / 工具描述', () => {
  it('开场词写明终审判过后先 publish_channel_post 再 report_finished，顺序不得反跳', () => {
    const judgement = { state: 'unavailable' as const, source: 'get_news_material' as const, itemId: '', message: '无', text: '' }
    const goal = goalOf(material, { canglin: '苍鳞 · 素材', snake: '巳蛇 · 新闻编辑部', writer: '墨鳞 · 观点评论' }, judgement)
    expect(goal).toContain('publish_channel_post')
    expect(goal).toContain('report_finished')
    expect(goal).toContain('先调 publish_channel_post')
    expect(goal).toContain('没发出去：')
    expect(goal.indexOf('publish_channel_post')).toBeLessThan(goal.lastIndexOf('report_finished'))
  })

  it('第 9 棒「终审」交付要求只审对错并补先发布再上报', () => {
    expect(FINAL_REVIEW_DELIVERABLE_TEXT).toContain('只审对错')
    expect(FINAL_REVIEW_DELIVERABLE_TEXT).toContain('publish_channel_post')
    expect(FINAL_REVIEW_DELIVERABLE_TEXT).toContain('sent/unconfirmed')
    expect(FINAL_REVIEW_DELIVERABLE_TEXT).toContain('report_finished')
    expect(FINAL_REVIEW_DELIVERABLE_TEXT).toContain('没发出去：')
  })

  it('publish-review 技能：稿定稿→先发布→再上报；旧「不能发帖/没有发布接口」清零', () => {
    const skill = readFileSync(new URL('../skills/publish-review/SKILL.md', import.meta.url), 'utf8')
    expect(skill).toContain('稿定稿 → 先发布 → 再上报')
    expect(skill).toContain('publish_channel_post')
    expect(skill).toContain('report_finished')
    expect(skill).not.toContain('不能发帖')
    expect(skill).not.toContain('没有发布接口')
  })

  it('report_finished 描述：succeeded 前先发布；旧「不要再等发布回执」清零', () => {
    const description = createReportFinishedTool().description
    expect(description).toContain('succeeded 前先调 `publish_channel_post`')
    expect(description).toContain('sent/unconfirmed')
    expect(description).not.toContain('不要再等发布回执')
  })

  it('发布写回：失败/无通道也写 payload.post 与 delivery（不再空壳）', async () => {
    const appended: Array<Record<string, unknown>> = []
    const workLog = {
      detail: () => ({ workKey: 'postgen:writeback@t', items: [{ revision: 1, status: 'running', payload: {} }] as never, bodyState: 'ok' as const }),
      appendWorkLog: (entry: unknown) => { appended.push(entry as Record<string, unknown>); return entry as never }
    }
    const wrote = writeBackPublishedPost(workLog as never, {
      requestKey: 'postgen:writeback@t', title: TITLE, body: '正'.repeat(220), status: 'failed', at: 1_000
    })
    expect(wrote).toBe(true)
    const payload = appended[0]!.payload as Record<string, unknown>
    expect(payload.post).toEqual({ title: TITLE, body: '正'.repeat(220) })
    expect(payload.delivery).toMatchObject({ state: 'failed' })
  })
})

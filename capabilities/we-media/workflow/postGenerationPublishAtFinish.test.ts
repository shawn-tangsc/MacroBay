import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import type { GroupTaskFinish, GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { forgetReportedFinishesForTest, reportGroupTaskFinished } from '@platform/ai/agent/capabilities/postGeneration'
import { forgetPostDeliveryOnceForTest } from '@platform/channels/channelPostDeliveryOnce'
import {
  setPublishChannelPostPorts, setPublishChannelPostRecordHook
} from '@platform/channels/publishChannelPostCore'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'
import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { createReportFinishedTool } from '@platform/desktop/main/mcp/tools/reportFinishedTool'

import {
  finishOf,
  goalOf,
  settleFinishPushOf,
  toBoardState,
  writeBackPublishedPost,
  wirePostBoard,
  type PostGenerationMaterial
} from '@capabilities/we-media'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { FINAL_REVIEW_DELIVERABLE_TEXT } from './postGenerationOriginSteps'

/**
 * §9.34 收口：不再自动发布（成稿等用户点发送）；这里只留存活收口件（结束通知、写回）与口径同步。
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
    stepOf(6, '正文', `【标题】${TITLE}\n${BODY}`, withFields ? { 正文: '正'.repeat(220), title: TITLE } : undefined),
    stepOf(7, '终审', input?.finalReview ?? '结论：过\n理由：对错齐')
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
  it('report_finished succeeded → 收口不自动发布、不推读者通道；成稿等用户点发送', async () => {
    const { open, read } = wireBoard()
    const workKey = 'postgen:reported@t'
    open(workKey)
    reportGroupTaskFinished(workKey, { status: 'succeeded', detail: `成稿（待发送）：${TITLE}` })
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
    expect(deliveries).toHaveLength(0)
    expect(pushed).toHaveLength(0)
    expect(settled.pushState).toMatchObject({ state: 'none', reason: 'awaiting-send' })
    expect(boardStateOf(read(), workKey)).toBe('writing')
  })

  it('发布端口配置成失败也不被收口调用；成稿不推失败通知', async () => {
    const { open, read } = wireBoard()
    const workKey = 'postgen:failed@t'
    open(workKey)
    const deliveries: string[] = []
    setPublishChannelPostPorts({ deliver: async ({ text }: { text: string }) => {
      deliveries.push(text)
      return { status: 'failed' as const, at: 1_000 }
    } })
    const pushed: Array<{ rendered?: Record<string, { body?: string }> }> = []
    const settled = await settleFinishPushOf({
      finish: finishOfSucceeded(), run: runOf(workKey), material,
      push: async (draft) => { pushed.push(draft as never) }
    })
    expect(settled.finish.status).toBe('succeeded')
    expect(deliveries).toHaveLength(0)
    expect(pushed).toHaveLength(0)
    expect(settled.pushState).toMatchObject({ state: 'none', reason: 'awaiting-send' })
    expect(boardStateOf(read(), workKey)).toBe('writing')
  })
})

describe('§9.15/§9.32 同步：开场词 / 终审交付要求 / 技能 / 工具描述', () => {
  it('开场词写明终审判过后收成稿并 report_finished、不调 publish_channel_post', () => {
    const judgement = { state: 'unavailable' as const, source: 'get_news_material' as const, itemId: '', message: '无', text: '' }
    const goal = goalOf(material, { canglin: '苍鳞 · 素材', snake: '巳蛇 · 新闻编辑部', writer: '墨鳞 · 观点评论' }, judgement)
    expect(goal).toContain('report_finished')
    expect(goal).toContain('成稿')
    expect(goal).toContain('不调 publish_channel_post')
    expect(goal).not.toContain('先调 publish_channel_post')
  })

  it('第 8 棒「终审」交付要求只审对错、不过只交结论不报 failed、过才收成稿、不调 publish_channel_post', () => {
    expect(FINAL_REVIEW_DELIVERABLE_TEXT).toContain('只审对错')
    expect(FINAL_REVIEW_DELIVERABLE_TEXT).toContain('report_finished')
    expect(FINAL_REVIEW_DELIVERABLE_TEXT).toContain('成稿')
    expect(FINAL_REVIEW_DELIVERABLE_TEXT).toContain('不要调 `publish_channel_post`')
    expect(FINAL_REVIEW_DELIVERABLE_TEXT).not.toContain('sent/unconfirmed')
    expect(FINAL_REVIEW_DELIVERABLE_TEXT).toContain('不要调 `report_finished(failed)`')
    expect(FINAL_REVIEW_DELIVERABLE_TEXT).toContain('最多退回改稿 3 轮')
    expect(FINAL_REVIEW_DELIVERABLE_TEXT).not.toContain('只退一轮')
    expect(FINAL_REVIEW_DELIVERABLE_TEXT).not.toContain('不过/失败照旧报 failed')
  })

  it('publish-review 技能：稿定稿→收成稿→上报；旧「不能发帖/没有发布接口」清零', () => {
    const skill = readFileSync(new URL('../skills/publish-review/SKILL.md', import.meta.url), 'utf8')
    expect(skill).toContain('稿定稿 → 收成稿 → 上报')
    expect(skill).toContain('report_finished')
    expect(skill).toContain('不调 `publish_channel_post`')
    expect(skill).not.toContain('不能发帖')
    expect(skill).not.toContain('没有发布接口')
  })

  it('report_finished 描述：succeeded 收成稿、不调 publish_channel_post；旧「不要再等发布回执」清零', () => {
    const description = createReportFinishedTool().description
    expect(description).toContain('report_finished(succeeded)')
    expect(description).toContain('不要调 publish_channel_post')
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

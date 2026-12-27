import { DatabaseSync } from 'node:sqlite'

import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import type { HostRoomClient } from '@platform/ai/agent/capabilities/rooms'
import {
  forgetGroupTaskRoomsForTest,
  runningGroupTaskOrders,
  setGroupTaskRooms,
  submitGroupTaskDelivery
} from '@platform/ai/agent/capabilities/groupTask'
import { forgetPostDeliveryOnceForTest, setPersistedPostPublishedLookup } from '@platform/channels/channelPostDeliveryOnce'
import { setPublishChannelPostPorts, setPublishChannelPostRecordHook } from '@platform/channels/publishChannelPostCore'
import { forgetReportedFinishesForTest } from '@platform/ai/agent/capabilities/postGeneration'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { workLogPolicy } from '@platform/agent-hall/contracts/workLog'

import {
  createPostGenerationRunner as createPostGenerationRunnerRaw,
  type PostGenerationRequestWithFlow,
  registerPostAgentDirectory,
  registerPostKickoffCopy,
  registerPostNewsReadPort,
  setPostReadyWriter,
  weMediaRoleRows
} from '@capabilities/we-media'
import { postNewsReadPort } from '@capabilities/intelligence'
import { newsInterpretationTemplateText } from '@capabilities/intelligence/browser'

const createPostGenerationRunner: typeof createPostGenerationRunnerRaw = (input) =>
  createPostGenerationRunnerRaw({ ...input, pollMs: input.pollMs ?? 20 })

const BOTS = [
  { id: 'bot-snake', name: '巳蛇 · 新闻编辑部' },
  { id: 'bot-molin', name: '墨鳞 · 观点评论' },
  { id: 'bot-canglin', name: '苍鳞 · 素材' }
] as const

const BRIEF = {
  thesis: '拿着 stETH 的人不用动',
  evidence: ['估算约 3.27 亿美元，截至 10:00'],
  reader: '同资产持有人，怕被赎回折价',
  numbers: { allow: ['3.27 亿美元'], forbid: ['不要拿两个数做换算'] }
}
const PACK = {
  version: 1 as const,
  items: [{ ref: 'news:n1', kind: 'article', status: 'ok', content: 'sourcePack 原文全文' }]
}
const FROZEN_PACK = {
  version: 1 as const,
  items: [{
    ref: 'frozen:n1', kind: 'article' as const, title: null, url: null, publishedAt: null,
    fetchedAt: null, expiresAt: null, status: 'ok' as const, reason: null,
    content: '试跑冻结 sourcePack 原文', data: null
  }]
}
const TITLE = '拿着 stETH 的人先别动'
const BODY = `第一段事实：stETH 赎回排队。\n${'稿'.repeat(240)}`
const MATERIAL = {
  itemId: 'news-1', title: 'Lido Assists Launchnodes',
  body: '2026-12-25 03:00 旧闻正文，冻结重放。' + '正'.repeat(300),
  publishedAt: '2026-12-25T03:00:00.000Z', url: 'https://example.com/news-1'
}
const GATED_SEED = {
  candidateId: 'cand-1', pool: 'material' as const, role: 'primary' as const, title: MATERIAL.title, text: MATERIAL.body,
  gateConclusion: { canWrite: 'writable' as const, validityKind: 'none' as const, reason: '可写', decidedAt: 1 }
}
const STEP_TEXTS: Readonly<Record<string, string>> = {
  初判: '初判：交 brief 与 sourcePack',
  正文: `【标题】${TITLE}\n\n${BODY}`,
  终审: '结论：过\n理由：对错齐'
}

function fakeRooms(
  initialFields: () => Readonly<Record<string, unknown>>,
  options?: Readonly<{ rejectFirstFinal?: boolean }>
): {
  client: HostRoomClient
  posts: string[]
  createdMembers: string[][]
  notices: string[]
  seenSteps: string[]
} {
  const posts: string[] = []
  const createdMembers: string[][] = []
  const notices: string[] = []
  const seenSteps: string[] = []
  let lastStep = ''
  const entries = new Map<string, number>()
  const client: HostRoomClient = {
    createRoom: async (input) => {
      createdMembers.push([...input.members])
      return { ok: true, value: { roomId: 'room-1', name: input.name } }
    },
    updateRoom: async (input) => {
      notices.push(input.notice ?? '')
      return { ok: true, value: { roomId: input.roomId, name: 'x', notice: input.notice ?? '' } }
    },
    postMessage: async ({ text }) => { posts.push(text); return { ok: true, value: null } },
    roomIdByName: async () => ({ ok: true, value: null }),
    readState: async () => ({ ok: true, value: { bots: BOTS.map((bot) => ({ ...bot })) } }),
    progress: async () => {
      const order = runningGroupTaskOrders().filter((entry) => entry.workKey.startsWith('postgen:')).at(-1)
      if (order !== undefined) {
        const step = order.currentStep
        if (step !== '' && step !== lastStep) {
          seenSteps.push(step)
          entries.set(step, (entries.get(step) ?? 0) + 1)
          lastStep = step
        }
        const attempt = entries.get(step) ?? 1
        if (step === '初判') {
          submitGroupTaskDelivery({ workKey: order.workKey, step, content: STEP_TEXTS['初判']!, fields: initialFields() })
        } else if (step === '正文') {
          const revised = attempt > 1
          submitGroupTaskDelivery({
            workKey: order.workKey, step,
            content: `${STEP_TEXTS['正文']!}${revised ? '\n（按终审退回改过）' : ''}`,
            fields: { 正文: revised ? `${BODY}\n（改）` : BODY, title: TITLE }
          })
        } else if (step === '终审') {
          const reject = options?.rejectFirstFinal === true && attempt === 1
          submitGroupTaskDelivery({
            workKey: order.workKey, step,
            content: reject ? '结论：不过：改标题（读者读不懂）' : STEP_TEXTS['终审']!,
            fields: reject
              ? { verdict: '不过', reason: '改标题（读者读不懂）', round: 1, title: null }
              : { verdict: '过', reason: '对错齐', round: attempt, title: null }
          })
        }
      }
      return { ok: true, value: [{ callId: 'c1', replies: [], speaking: [] }] }
    }
  }
  return { client, posts, createdMembers, notices, seenSteps }
}

function seededStore() {
  const db = new DatabaseSync(':memory:')
  return { db, store: createWorkLogStoreCore(db) }
}

beforeAll(() => {
  configureHallStreamTextResolvers({
    productOrSentiment: (_language, key) => key,
    product: (_language, key) => key
  })
  registerPostAgentDirectory(weMediaRoleRows.map((role) => ({
    agentId: role.agentId, title: role.title, en: role.en, zh: role.zh, emoji: role.emoji
  })))
  registerPostNewsReadPort(postNewsReadPort)
  registerPostKickoffCopy({
    receivedLine: newsInterpretationTemplateText.receivedLine['zh-CN'],
    sectionTitles: newsInterpretationTemplateText.sectionTitles['zh-CN']
  })
})

beforeEach(() => {
  setPublishChannelPostPorts({ deliver: async () => ({ status: 'failed' as const, at: 1_000 }) })
  setPublishChannelPostRecordHook(null)
  setPersistedPostPublishedLookup(() => undefined)
})

afterEach(() => {
  forgetGroupTaskRoomsForTest()
  forgetPostDeliveryOnceForTest()
  forgetReportedFinishesForTest()
  setPostReadyWriter(undefined)
  setPublishChannelPostPorts(null as never)
  setPublishChannelPostRecordHook(null)
})

function latestPayloadOf(db: DatabaseSync): Record<string, unknown> {
  const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
  const final = rows.at(-1)!
  expect(final.status).toBe('succeeded')
  return JSON.parse(String(final.payload_json)) as Record<string, unknown>
}

describe('§9.60 三棒流程整单（flowVersion=three-step）：3 棒、2 人、schema 5、brief+sourcePack', () => {
  it('初判→正文→终审走完成稿：成员只有巳蛇+墨鳞，记录 schema 5 带 brief/sourcePack、不伪造旧 8 字段；正常成稿写 ready 并推手机一次', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(() => ({ brief: BRIEF, sourcePack: PACK }))
    setGroupTaskRooms(rooms.client)
    const readyWrites: Array<Record<string, unknown>> = []
    setPostReadyWriter((input) => { readyWrites.push({ ...input }); return 'ready' })
    const sent: unknown[] = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material: MATERIAL,
      recentPublished: () => [],
      submitNotification: async (draft) => { sent.push(draft); return undefined }
    })
    const request: PostGenerationRequestWithFlow = {
      title: MATERIAL.title,
      body: MATERIAL.body,
      itemId: MATERIAL.itemId,
      publishedAt: MATERIAL.publishedAt,
      url: MATERIAL.url,
      source: 'news',
      flowVersion: 'three-step',
      seedCandidates: [GATED_SEED]
    }
    const result = await runner(request)
    expect(result.ok, result.detail).toBe(true)
    expect(result.detail).toBe('成稿（待发送）')

    // 建群只拉两人（巳蛇+墨鳞），不再有苍鳞；公告按 3 棒列、没有旧 8 棒步骤。
    expect(rooms.createdMembers).toEqual([['bot-snake', 'bot-molin']])
    expect(rooms.notices[0]).toContain('巳蛇 · 新闻编辑部：交 初判')
    expect(rooms.notices[0]).toContain('墨鳞 · 观点评论：交 正文')
    expect(rooms.notices[0]).toContain('巳蛇 · 新闻编辑部：交 终审')
    expect(rooms.notices[0]).not.toContain('苍鳞 · 素材')
    expect(rooms.notices[0]).not.toContain('交 素材单')
    expect(rooms.notices[0]).not.toContain('交 三候选')
    expect(rooms.notices[0]).not.toContain('开工卡卡面')
    expect(rooms.notices[0]).not.toContain('交 逻辑大纲')
    expect(rooms.posts[0]).toContain('三棒＝初判 → 正文 → 终审')
    expect(rooms.posts[0]).toContain('fields.brief')
    expect(rooms.posts[0]).not.toContain('苍鳞 · 素材')
    expect(rooms.posts[0]).not.toContain('postgen/1-material')

    const payload = latestPayloadOf(db)
    expect(payload.schema).toBe(5)
    expect(payload.trial).toBeUndefined()
    expect(payload.trialControlWorkKey).toBeUndefined()
    const steps = payload.steps as Array<Record<string, unknown>>
    expect(steps.map((step) => step.name)).toEqual(['初判', '正文', '终审'])
    expect(steps.map((step) => step.index)).toEqual([0, 1, 2])
    expect(steps.map((step) => step.actor)).toEqual(['巳蛇 · 新闻编辑部', '墨鳞 · 观点评论', '巳蛇 · 新闻编辑部'])
    expect(payload.members).toEqual(['巳蛇 · 新闻编辑部', '墨鳞 · 观点评论'])
    expect(payload.brief).toEqual(BRIEF)
    expect(payload.sourcePack).toMatchObject({ version: 1, items: [expect.objectContaining({ ref: 'news:n1' })] })
    // 新流程不写/可省旧 8 棒字段（不伪造）。
    expect(payload.plan).toBeUndefined()
    expect(payload.prep).toBeUndefined()
    expect(payload.materialSheet).toBeUndefined()
    expect(payload.outline).toBeUndefined()
    expect(payload.reviews).toMatchObject({ final: { verdict: '过' } })
    expect(Object.keys(payload.reviews as Record<string, unknown>)).toEqual(['final'])
    expect(payload.post).toMatchObject({ title: TITLE, body: BODY })
    expect(payload.delivery).toMatchObject({ state: 'none', reason: 'awaiting-send' })
    expect((payload.steps as Array<Record<string, unknown>>)[0]!.fields).toMatchObject({ brief: BRIEF })
    expect(typeof payload.seconds).toBe('number')
    // 正常三棒单：成稿写 ready 一次、推成稿手机一次。
    expect(readyWrites).toHaveLength(1)
    expect(readyWrites[0]).toMatchObject({ title: TITLE, body: BODY })
    expect(sent).toHaveLength(1)
  })

  it('终审「不过：改标题」只退回第 2 棒正文（index 1）重交正文+标题，初判不重跑；复审一轮后成稿 rounds=2', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(() => ({ brief: BRIEF, sourcePack: PACK }), { rejectFirstFinal: true })
    setGroupTaskRooms(rooms.client)
    const readyWrites: unknown[] = []
    setPostReadyWriter((input) => { readyWrites.push({ ...input }); return 'ready' })
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material: MATERIAL,
      recentPublished: () => [],
      submitNotification: async () => undefined
    })
    const request: PostGenerationRequestWithFlow = {
      title: MATERIAL.title,
      body: MATERIAL.body,
      itemId: MATERIAL.itemId,
      publishedAt: MATERIAL.publishedAt,
      url: MATERIAL.url,
      source: 'news',
      flowVersion: 'three-step',
      seedCandidates: [GATED_SEED]
    }
    const result = await runner(request)
    expect(result.ok, result.detail).toBe(true)
    expect(rooms.seenSteps).toEqual(['初判', '正文', '终审', '正文', '终审'])
    expect(rooms.seenSteps.filter((step) => step === '初判')).toHaveLength(1)
    const payload = latestPayloadOf(db)
    expect(payload.reviews).toMatchObject({ final: { verdict: '过', rounds: 2 } })
    expect(payload.post).toMatchObject({ title: TITLE })
    expect(String((payload.post as Record<string, unknown>).body)).toContain('（改）')
    expect(readyWrites).toHaveLength(1)
  })

})

describe('§9.60.4 A/B 试跑：冻结 sourcePack、副作用关闭（不写 board/不推手机/不标 used/不发布）', () => {
  it('trial 单：初判原样写入冻结 sourcePack、记录带 trial 标记与 post/steps/seconds；ready 写口与推送都不调用', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(() => ({ brief: BRIEF }))
    setGroupTaskRooms(rooms.client)
    const readyWrites: unknown[] = []
    setPostReadyWriter((input) => { readyWrites.push({ ...input }); return 'ready' })
    const sent: unknown[] = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material: MATERIAL,
      recentPublished: () => [],
      submitNotification: async (draft) => { sent.push(draft); return undefined }
    })
    const trialRequest: PostGenerationRequestWithFlow = {
      title: MATERIAL.title,
      body: MATERIAL.body,
      itemId: MATERIAL.itemId,
      publishedAt: MATERIAL.publishedAt,
      url: MATERIAL.url,
      source: 'news',
      flowVersion: 'three-step',
      trial: { controlWorkKey: 'postgen:对照@2026-12-27T02:25:35.092Z' },
      trialSourcePack: FROZEN_PACK,
      seedCandidates: [GATED_SEED]
    }
    const result = await runner(trialRequest)
    // 旧素材（12-25）过了时效硬线；试跑是对照冻结重放，不建群前拒时效、不写时效驳回记录。
    expect(result.ok, result.detail).toBe(true)
    expect(readyWrites).toHaveLength(0)
    expect(sent).toHaveLength(0)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows.some((row) => String(row.work_key).includes('时效驳回'))).toBe(false)
    const payload = latestPayloadOf(db)
    expect(rows.at(-1)!.status).toBe('succeeded')
    expect(payload.schema).toBe(5)
    expect(payload.trial).toEqual({ controlWorkKey: 'postgen:对照@2026-12-27T02:25:35.092Z' })
    expect(payload.trialControlWorkKey).toBe('postgen:对照@2026-12-27T02:25:35.092Z')
    const steps = payload.steps as Array<Record<string, unknown>>
    // 模型只交了 brief；运行器把 trialSourcePack 原样写入初判 fields.sourcePack、记录与下游交接。
    expect(steps[0]!.fields).toMatchObject({ brief: BRIEF })
    expect((steps[0]!.fields as Record<string, unknown>).sourcePack).toEqual(
      expect.objectContaining({ version: 1, items: [expect.objectContaining({ ref: 'frozen:n1', content: '试跑冻结 sourcePack 原文' })] })
    )
    expect(payload.sourcePack).toMatchObject({ items: [expect.objectContaining({ ref: 'frozen:n1' })] })
    expect(payload.brief).toEqual(BRIEF)
    expect(payload.post).toMatchObject({ title: TITLE, body: BODY })
    expect(steps).toHaveLength(3)
    expect(typeof payload.seconds).toBe('number')
    // token 记账沿用既有机制：有真实 usage 写 tokens，读不到写 tokensUnavailable（不写假 0）。
    expect('tokens' in payload || payload.tokensUnavailable === true).toBe(true)
    // 不发布：成功收口 delivery 记 awaiting-send。
    expect(payload.delivery).toMatchObject({ state: 'none', reason: 'awaiting-send' })
  })

  it('trial + frozenInitialConclusion（无 gate 结论种子）：沿用旧单初判不重判；记录保留冻结初判，副作用关闭', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(() => ({ brief: BRIEF }))
    setGroupTaskRooms(rooms.client)
    const readyWrites: unknown[] = []
    setPostReadyWriter((input) => { readyWrites.push({ ...input }); return 'ready' })
    const sent: unknown[] = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material: MATERIAL,
      recentPublished: () => [],
      submitNotification: async (draft) => { sent.push(draft); return undefined }
    })
    const frozenInitialConclusion = {
      text: '【初判】能写：旧单结论原文', at: '2026-12-26T10:50:59.691Z', revision: 18, seq: 19346,
      verdict: '能写', reason: null, plan: { form: 'opinion-comment', writer: '墨鳞 · 观点评论', defaulted: false }
    }
    const controlWorkKey = 'postgen:对照戌狗@2026-12-26T10:50:59.691Z'
    const request: PostGenerationRequestWithFlow = {
      title: MATERIAL.title,
      body: MATERIAL.body,
      itemId: MATERIAL.itemId,
      publishedAt: MATERIAL.publishedAt,
      url: MATERIAL.url,
      source: 'news',
      flowVersion: 'three-step',
      trial: { controlWorkKey, frozenInitialConclusion },
      trialSourcePack: FROZEN_PACK,
      seedCandidates: [{
        candidateId: 'cand-old', role: 'primary', pool: 'material', title: MATERIAL.title, text: MATERIAL.body
      }]
    }
    const result = await runner(request)
    expect(result.ok, result.detail).toBe(true)
    expect(readyWrites).toHaveLength(0)
    expect(sent).toHaveLength(0)
    expect(rooms.posts[0]).toContain(frozenInitialConclusion.text)
    expect(rooms.posts[0]).toContain('opinion-comment')
    const payload = latestPayloadOf(db)
    expect(payload.schema).toBe(5)
    expect(payload.trial).toEqual({ controlWorkKey, frozenInitialConclusion })
    expect(payload.brief).toEqual(BRIEF)
    expect(payload.post).toMatchObject({ title: TITLE, body: BODY })
    expect((payload.steps as Array<Record<string, unknown>>).map((step) => step.name)).toEqual(['初判', '正文', '终审'])
  })
})

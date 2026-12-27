import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { zstdCompressSync } from 'node:zlib'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { forgetPostDeliveryOnceForTest, setPersistedPostPublishedLookup } from '@platform/channels/channelPostDeliveryOnce'
import { setPublishChannelPostPorts, setPublishChannelPostRecordHook } from '@platform/channels/publishChannelPostCore'

import {
  forgetGroupTaskRoomsForTest,
  runningGroupTaskOrders,
  setGroupTaskRooms,
  submitGroupTaskDelivery
} from '@platform/ai/agent/capabilities/groupTask'
import { setDshProcessAccess } from '@platform/ai/agent/capabilities/runtime'
import type { HostRoomClient } from '@platform/ai/agent/capabilities/rooms'
import {
  forgetReportedFinishesForTest,
  postRevisionDraftOf,
  reportGroupTaskFinished,
  recordPostRevisionChannel,
  recordPostRevisionDelivery
} from '@platform/ai/agent/capabilities/postGeneration'

import { workLogPolicy } from '@platform/agent-hall/contracts/workLog'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import { createReportFinishedTool } from '@platform/desktop/main/mcp/tools/reportFinishedTool'
import { createPostGenerationRunner as createPostGenerationRunnerRaw, reviewVerdictOf } from '@capabilities/we-media'
import { appendRunVersion } from './postGenerationRecordWrite'
import { postgenRuleEmbedTextOf } from './postgenStepRules'
import { stepNameOfMarker } from './postGenerationStepMarkers'
import { registerPostRecordReader } from '@capabilities/we-media'
import { planFormOf, prepOfCardAndOutline, setPostReadyWriter } from '@capabilities/we-media'

/** 本文件守旧 8 棒行为：缺省请求在本测试夹具里显式走 legacy-8（生产默认已切 three-step）。 */
const createPostGenerationRunner: typeof createPostGenerationRunnerRaw = (input) => {
  const runner = createPostGenerationRunnerRaw({ ...input, pollMs: input.pollMs ?? 20 })
  return (request) => {
    if (request !== undefined) return runner({ ...request, flowVersion: request.flowVersion ?? 'legacy-8' })
    const injected = input.material
    if (injected === undefined) return runner(undefined)
    return runner({
      title: injected.title,
      body: injected.body,
      ...(injected.itemId === undefined || injected.itemId === '' ? {} : { itemId: injected.itemId }),
      ...(injected.publishedAt === undefined || injected.publishedAt === '' ? {} : { publishedAt: injected.publishedAt }),
      ...(injected.url === undefined || injected.url === '' ? {} : { url: injected.url }),
      source: 'quoted',
      flowVersion: 'legacy-8'
    })
  }
}

/**
 * 「生成帖子」新线的守卫（2026-12-13）：
 * 1. 素材来自注入的新闻（标题原样进群名与对象），不从天上掉；
 * 2. 写手五步固定同一只（观点评论由墨鳞写），平台只发第一条开场；
 * 3. 记录挂巳蛇名下（zodiac-snake），payload 里带那条新闻的 itemId 与三棒原文；
 * 4. 运行时没注册房间客户端时不假装跑过。
 */
const material = {
  itemId: 'news-1',
  title: 'BTC 算力创新高',
  body: '正'.repeat(500),
  publishedAt: '2026-12-13T01:00:00.000Z',
  url: 'https://example.com/news-1'
}

/** 群成员（用户 2026-12-13 C 方案）：巳蛇、苍鳞、三只写手全在群里；白鳞不再出场。 */
const BOTS = [
  { id: 'bot-chief', name: '小道童一卦' },
  { id: 'bot-canglin', name: '苍鳞 · 素材' },
  { id: 'bot-qinglin', name: '墨鳞 · 观点评论' },
  { id: 'bot-molin', name: '墨鳞 · 观点评论' },
  { id: 'bot-jinlin', name: '金鳞 · 盘口' },
  { id: 'bot-snake', name: '巳蛇 · 新闻编辑部' }
] as const

const SNAKE_SPEAKER = { botId: 'bot-snake', name: '巳蛇 · 新闻编辑部' }
const CANGLIN_SPEAKER = { botId: 'bot-canglin', name: '苍鳞 · 素材' }
const QINGLIN_SPEAKER = { botId: 'bot-qinglin', name: '青鳞 · 观潮' }
const MOLIN_SPEAKER = { botId: 'bot-molin', name: '墨鳞 · 观点评论' }

/** 8 棒流程每一步的发言人（写手四步固定同一只墨鳞）。 */
const STEP_SPEAKERS = [
  SNAKE_SPEAKER,
  CANGLIN_SPEAKER,
  MOLIN_SPEAKER,
  SNAKE_SPEAKER,
  MOLIN_SPEAKER,
  MOLIN_SPEAKER,
  MOLIN_SPEAKER,
  SNAKE_SPEAKER
] as const

/** 每一步的默认交付（§9.47.3 新 8 棒：正文棒同次交成品正文+成品标题，随后唯一一次终审）。 */
const DEFAULT_STEP_TEXTS = [
  '初判：能，要看 BTC 算力与成本线这两方面；判断是成本抬升压价，钱上是先别加仓。',
  '素材单：\n事实句：算力创高\n原文引句：「算力 1,050 EH/s」\n读数明细：成本 48,000 美元（2026-12-13）\n来源与链接：https://example.com/news-1（2026-12-13T01:00:00Z）\n发布时间：2026-12-13T01:00:00Z\n传导：算力→成本→价格\n失效条件：算力跌破 800 EH/s',
  '三候选：\n1 算力成本抬升｜理由：单位成本曲线在抬\n2 价格还没反映｜理由：合约持仓背离\n3 算力外溢｜理由：同业扩产',
  '选观点：选第 2 条，理由是价格与成本背离最直接。',
  '素材：BTC 算力创新高\n问题：对持币的人意味着什么\n受众与标的：BTC 持有者\n传导：算力 → 成本 → 价格\n关键读数：算力 1,050 EH/s；成本 48,000 美元（含参与成本：费率 0.3%）\n论证：成本抬升压制抛压\n简报：一页纸\n钱怎么办：窗口 1 月；触发 48,000 跌破；不满足就不动\n身份：持仓读者\n心情：观望\n体裁：观点评论\n痛点：怕成本线一到就被迫减仓\n痒点：别人提前动手\n爽点：一句话知道该不该加仓',
  '逻辑大纲：\n① 判断：还不到卖的时候\n② 数据：算力 1,050 EH/s，成本 48,000 美元\n③ 换算：每枚浮亏约 3,000 美元\n④ 行动：窗口 1 月；触发 48,000 跌破；不满足就不动\n⑤ 成本与门槛：费率 0.3%\n⑥ 情绪落点：成本线就在脚下',
  `【标题】算力新高不是利好，是成本线在抬\n【正文】\n${'稿'.repeat(220)}`,
  '【终审】\n结论：过\n理由：事实、数字、来源、逻辑、身份、合规、六段齐；标题成品且与正文一致'
] as const

/** 开场/公告业务正文（§9.39 起规则/核心全文随开场给出，旧断言只查业务段，不查随附规则正文）。 */
const businessOpeningOf = (text: string | undefined): string => (text ?? '').split(postgenRuleEmbedTextOf(0)).join('')

const fakeRooms = (
  repliesAtPoll: number,
  texts?: readonly string[],
  extra?: Readonly<{
    createReason?: string
    /** 用例用它模拟显式重交（如正文成品覆盖）；在标题棒那轮提交过去步的覆盖。 */
    resubmit?: readonly Readonly<{ step: string; content: string }>[]
    /** 用例自己控提交时机（如验证 gated 第 0 棒【初判】能落步）。 */
    manualSubmit?: boolean
    onProgress?: (order: Readonly<{ workKey: string; currentStep: string; stepNames: readonly string[] }>) => void
  }>,
  laterTexts?: readonly string[],
  /** 换谁来说那五步写手话（默认固定写手墨鳞；旁听用例另传）。 */
  speakers: readonly Readonly<{ botId: string; name: string }>[] = STEP_SPEAKERS,
  /** 插在某一步之前的一句「旁听抢话」：`at` 是步骤序号，这一句不算那一棒。 */
  interjections: readonly Readonly<{
    at: number
    speaker: Readonly<{ botId: string; name: string }>
    text: string
  }>[] = []
) => {
  let polls = 0
  const posts: string[] = []
  const created: string[] = []
  /** 建群时真正递上去的成员 id（2026-12-14：认 id 不认显示名，改名不再挡建群）。 */
  const createdMembers: string[][] = []
  const notices: string[] = []
  const list = texts ?? DEFAULT_STEP_TEXTS
  const client: HostRoomClient = {
    createRoom: async (input) => {
      created.push(input.name)
      createdMembers.push([...input.members])
      // 建群被拒（2026-12-13 真机：同名群）——宿主原话原样带回来。
      return extra?.createReason === undefined
        ? { ok: true, value: { roomId: 'room-1', name: input.name } }
        : { ok: false, reason: extra.createReason }
    },
    updateRoom: async (input) => { notices.push(input.notice ?? ''); return { ok: true, value: { roomId: input.roomId, name: 'x', notice: input.notice ?? '' } } },
    postMessage: async ({ text }) => { posts.push(text); return { ok: true, value: null } },
    roomIdByName: async () => ({ ok: true, value: null }),
    readState: async () => ({
      ok: true,
      value: { bots: BOTS.map((bot) => ({ ...bot })) }
    }),
    progress: async () => {
      polls += 1
      // 重跑（redo）后换一批文本：用例用它验「退回写手那一步、正文与标题一起重交」。
      const active = laterTexts !== undefined && polls > 2 ? laterTexts : list
      const count = polls >= repliesAtPoll ? active.length : 0
      const base = Date.parse('2026-12-13T02:00:00.000Z')
      const replies = active.slice(0, count).flatMap((text, index) => [
        ...interjections
          .filter((entry) => entry.at === index)
          .map((entry) => ({
            ...entry.speaker,
            text: entry.text,
            time: new Date(base + index * 1_000 - 500).toISOString()
          })),
        { ...speakers[index]!, text, time: new Date(base + index * 1_000).toISOString() }
      ])
      // §9.39.3：R2 postgen 只认显式 submit；群里的发言只作 chatting/监看，不再推进步骤。
      if (polls >= repliesAtPoll) {
        const order = runningGroupTaskOrders().filter((entry) => entry.workKey.startsWith('postgen:')).at(-1)
        const stepIndex = order === undefined ? -1 : order.stepNames.indexOf(order.currentStep)
        if (order !== undefined) extra?.onProgress?.(order)
        if (extra?.manualSubmit !== true && order !== undefined && stepIndex >= 0 && stepIndex < active.length) {
          submitGroupTaskDelivery({ workKey: order.workKey, step: order.currentStep, content: active[stepIndex]! })
        }
        if (extra?.manualSubmit !== true && order !== undefined && order.currentStep === '终审' && extra?.resubmit !== undefined) {
          for (const entry of extra.resubmit) {
            submitGroupTaskDelivery({ workKey: order.workKey, step: entry.step, content: entry.content })
          }
        }
      }
      return { ok: true, value: [{ callId: 'c1', replies, speaking: [] }] }
    }
  }
  return { client, posts, created, createdMembers, notices }
}

/** 收口兜底发布（§9.15）：默认发到假通道并记下发出的整篇；需要别的结局的用例自己覆盖端口。 */
let publishDeliveries: string[] = []
/** 模拟生产 wirePostBoard 的发布写回：发布成功时持久已发布成品（测试不额外写工作记录行，保持版数断言）。 */
const publishedPostByKey = new Map<string, { title: string; body: string }>()
beforeEach(() => {
  publishDeliveries = []
  publishedPostByKey.clear()
  setPublishChannelPostPorts({ deliver: async ({ text }) => { publishDeliveries.push(text); return { status: 'sent' as const, at: 1_000 } } })
  setPublishChannelPostRecordHook((record) => {
    if (record.status === 'sent' || record.status === 'unconfirmed') {
      publishedPostByKey.set(record.requestKey, { title: record.title, body: record.body })
    }
  })
  setPersistedPostPublishedLookup((workKey) => {
    const post = publishedPostByKey.get(workKey)
    return post === undefined ? undefined : { status: 'sent' as const, post }
  })
})

describe('§9.55 收口判据不看 running 快照的 ok/detail：终审过且成稿齐即 succeeded', () => {
  /** 真实竞态：终审提交在运行时轮询间隙异步到达——落位后立刻触发 ledger.finish(running snapshot ok=false detail '进行中')。 */
  const raceRooms = (options: Readonly<{ report: boolean }>) => {
    const submitted = new Set<string>()
    let roomName = ''
    const timers: Array<ReturnType<typeof setTimeout>> = []
    const client: HostRoomClient = {
      createRoom: async (input) => {
        roomName = input.name
        return { ok: true, value: { roomId: 'room-race', name: input.name } }
      },
      updateRoom: async (input) => ({ ok: true, value: { roomId: input.roomId, name: 'x', notice: input.notice ?? '' } }),
      postMessage: async () => ({ ok: true, value: null }),
      roomIdByName: async () => ({ ok: true, value: null }),
      readState: async () => ({ ok: true, value: { bots: BOTS.map((bot) => ({ ...bot })) } }),
      progress: async () => {
        const order = runningGroupTaskOrders().find((entry) => entry.workKey.startsWith('postgen:') && entry.workKey.includes(roomName))
        if (order !== undefined) {
          const index = order.stepNames.indexOf(order.currentStep)
          const token = `${order.workKey}:${order.currentStep}`
          if (index >= 0 && !submitted.has(token)) {
            submitted.add(token)
            if (order.currentStep === '终审') {
              // 不像普通步那样在 progress() 里同步提交——那样会被同一轮立刻应用、走 cursor>=specs 路径；
              // 这里故意等运行时空闲下来：下一次 sleep 期间到达，下一轮 applyPendingDeliveries 后立刻 ledger.finish(snapshot)。
              timers.push(setTimeout(() => {
                submitGroupTaskDelivery({ workKey: order.workKey, step: '终审', content: DEFAULT_STEP_TEXTS[index]! })
                if (options.report) {
                  timers.push(setTimeout(() => {
                    reportGroupTaskFinished(order.workKey, { status: 'succeeded', detail: '稿已定稿' })
                  }, 20))
                }
              }, 10))
            } else {
              submitGroupTaskDelivery({ workKey: order.workKey, step: order.currentStep, content: DEFAULT_STEP_TEXTS[index]! })
            }
          }
        }
        return { ok: true, value: [{ callId: 'c1', replies: [], speaking: [] }] }
      }
    }
    return { client, timers }
  }

  const runRace = async (report: boolean) => {
    const { db, store } = seededStore()
    const rooms = raceRooms({ report })
    setGroupTaskRooms(rooms.client)
    const writes: Array<{ workKey: string; title: string; body: string; at: number }> = []
    const sent: Array<Record<string, unknown>> = []
    setPostReadyWriter((input) => { writes.push({ ...input }); return 'ready' })
    try {
      const runner = createPostGenerationRunner({
        workLog: store, dataDir: '/tmp/never-read', material, pollMs: 80,
        submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
      })
      const result = await runner()
      const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
      return { result, rows, writes, sent, db }
    } finally {
      for (const timer of rooms.timers) clearTimeout(timer)
      setPostReadyWriter(undefined)
    }
  }

  it('异步终审落位后 ledger.finish 拿 running 快照（ok=false detail 进行中）→ 必得 succeeded，落 ready+成稿推手机一次，不推失败通知', async () => {
    const { result, rows, writes, sent } = await runRace(false)
    expect(result.ok, result.detail).toBe(true)
    expect(result.detail).toContain('成稿')
    expect(rows.every((row) => row.status !== 'failed')).toBe(true)
    const last = rows.at(-1)!
    expect(last.status).toBe('succeeded')
    const payload = JSON.parse(String(last.payload_json)) as Record<string, unknown>
    expect(payload.ok).toBe(true)
    expect(payload.detail).toBe('已完成 · 成稿（待发送）')
    const steps = payload.steps as Array<Record<string, unknown>>
    expect(steps.map((step) => step.name)).toEqual(['初判', '素材单', '三候选', '选观点', '开工卡', '逻辑大纲', '正文', '终审'])
    expect(last.actor_key).toBe('zodiac-snake')
    expect(writes).toHaveLength(1)
    expect(writes[0]!.title).toBe('算力新高不是利好，是成本线在抬')
    expect(writes[0]!.body).toContain('稿'.repeat(220))
    expect(sent).toHaveLength(1)
    const rendered = sent[0]!.rendered as Record<string, { body: string }>
    expect(rendered['zh-CN']!.body).toContain('算力新高不是利好，是成本线在抬')
    expect(rendered['zh-CN']!.body).not.toBe('进行中')
    expect(payload.readyPush).toMatchObject({ state: 'sent', channel: 'phone' })
    expect(payload.delivery).toMatchObject({ state: 'none', reason: 'awaiting-send' })
    expect(payload.fallback).toBeUndefined()
    expect(payload.fail).toBeUndefined()
  })

  it('终审过→稍后 report_finished(succeeded)：仍成稿 ready、只推成稿手机一次，不走兜底失败', async () => {
    const { result, rows, writes, sent } = await runRace(true)
    expect(result.ok, result.detail).toBe(true)
    expect(rows.every((row) => row.status !== 'failed')).toBe(true)
    const last = rows.at(-1)!
    expect(last.status).toBe('succeeded')
    const payload = JSON.parse(String(last.payload_json)) as Record<string, unknown>
    expect(payload.ok).toBe(true)
    expect((payload.steps as unknown[]).length).toBe(8)
    expect(writes).toHaveLength(1)
    expect(sent).toHaveLength(1)
    const rendered = sent[0]!.rendered as Record<string, { body: string }>
    expect(rendered['zh-CN']!.body).toContain('算力新高不是利好，是成本线在抬')
    expect(rendered['zh-CN']!.body).not.toBe('进行中')
    expect(payload.fallback).toBeUndefined()
    expect(payload.fail).toBeUndefined()
    expect(payload.readyPush).toMatchObject({ state: 'sent', channel: 'phone' })
  })
})
afterEach(() => {
  forgetGroupTaskRoomsForTest()
  forgetPostDeliveryOnceForTest()
  forgetReportedFinishesForTest()
  setPublishChannelPostPorts(null as never)
  setPublishChannelPostRecordHook(null)
  publishedPostByKey.clear()
  publishDeliveries = []
})

/**
 * 失败 detail 的硬口径（用户 2026-12-14 真机：「卡在 巳蛇 · 新闻编辑部…」不是原因）：
 * 先说为什么、不以「卡在」开头、一句话、不带内部码与棒次；宿主原话照实带时允许长一点。
 */
const expectHumanFailureOf = (detail: string): void => {
  expect(detail.startsWith('卡在')).toBe(false)
  expect(detail).not.toContain('\n')
  expect(detail).not.toMatch(/第\s*\d+\s*棒/u)
  expect(detail).not.toMatch(/create-room-refused|bot\/refused/u)
  expect([...detail].length).toBeLessThanOrEqual(80)
}

function seededStore() {
  const db = new DatabaseSync(':memory:')
  return { db, store: createWorkLogStoreCore(db) }
}

import { publishedReceiptOf } from '@capabilities/we-media'
import { finalAfterRunOf } from '@capabilities/we-media'
import {
  registerPostAgentDirectory, registerPostKickoffCopy, registerPostNewsReadPort, weMediaRoleRows
} from '@capabilities/we-media'
import { postNewsReadPort } from '@capabilities/intelligence'
import { newsInterpretationTemplateText } from '@capabilities/intelligence/browser'

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})

// 能力包自带的角色行与新闻读口：用例直接建 runner 时自己登记一次，不 import 产品。
registerPostAgentDirectory(weMediaRoleRows.map((role) => ({
  agentId: role.agentId, title: role.title, en: role.en, zh: role.zh, emoji: role.emoji
})))
registerPostNewsReadPort(postNewsReadPort)
registerPostKickoffCopy({
  receivedLine: newsInterpretationTemplateText.receivedLine['zh-CN'],
  sectionTitles: newsInterpretationTemplateText.sectionTitles['zh-CN']
})

describe('生成帖子：新线走群任务运行时', () => {
  it('八步接力（§9.47.3）：群名带新闻标题，记录挂巳蛇名下，开工卡 14 项与大纲都进 payload', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })

    const result = await runner()
    expect(result.ok, result.detail).toBe(true)

    // 群名三段合规，第三段是标题（标题原样，不是占位）。
    expect(rooms.created).toHaveLength(1)
    expect(rooms.created[0]).toMatch(/^巳蛇 · 生成帖子 · BTC 算力创新高/)
    // 公告按**步骤**列（8 棒）：初判 → 素材单 → 三候选 → 选观点 → 开工卡 14 项 → 逻辑大纲 → 正文（含成品标题）→ 终审。
    expect(rooms.notices[0]).toContain('巳蛇 · 新闻编辑部：交 初判')
    expect(rooms.notices[0]).toContain('墨鳞 · 观点评论：交 三候选')
    expect(rooms.notices[0]).toContain('卡面 14 项')
    expect(rooms.notices[0]).toContain('逻辑大纲')
    // 时效（用户 2026-12-14：2026 年 1 月的旧闻直接驳回）：开场摆两个时间，判由初判做。
    expect(rooms.notices[0]).toContain('素材发布时间')
    expect(rooms.notices[0]).toContain('事件发生时间')
    expect(rooms.posts[0]).toContain('素材发布时间：2026-12-13T01:00:00.000Z')
    expect(rooms.posts[0]).toContain('把这条新闻写成一帖。')
    expect(rooms.posts[0]).toContain('素材（来自新闻库）：【BTC 算力创新高】')
    expect(rooms.posts[0]).toContain('事件发生时间')
    expect(rooms.posts[0]).toContain('素材 id：news-1')
    expect(rooms.posts[0]).toContain('现在：')
    // 初判那一棒的交付要求里写了时效线（§9.33 普通素材默认 12 小时）。
    expect(rooms.notices[0]).toContain('12 小时')
    expect(rooms.notices[0]).toContain('正文：')
    expect(rooms.notices[0]).toContain('同棒同次交成品标题')
    // 开场只点第一个人（巳蛇先判能不能出）；之后 8 棒各有一条平台换段后的交接 seed。
    expect(rooms.posts).toHaveLength(8)
    expect(rooms.posts[0]).toContain('@巳蛇 · 新闻编辑部')

    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    // 一条主记录逐版演进：进行中 → 群已建好已点名 → 第 1 棒交付后的进行中版本 → 终态。
    expect(rows.length).toBeGreaterThanOrEqual(3)
    expect(rows.every((row) => row.actor_key === 'zodiac-snake')).toBe(true)
    expect(rows.slice(0, -1).every((row) => row.status === 'running')).toBe(true)
    expect(rows.at(-1)!.status).toBe('succeeded')

    const final = rows.at(-1)!
    const payload = JSON.parse(String(final.payload_json)) as Record<string, unknown>
    expect(payload.kind).toBe('post-generation')
    expect((payload.news as Record<string, unknown>).itemId).toBe('news-1')
    expect((payload.news as Record<string, unknown>).title).toBe('BTC 算力创新高')
    // 回执六项快照（契约 §4.2）：这一单有正文步、没交回执 → 六键全 null（不是整块 null）。
    expect('receipt' in payload).toBe(true)
    expect(payload.receipt).toEqual({ 爆点: null, 判断: null, 依据: null, 反证: null, 失效条件: null, 身份: null })
    expect((payload.steps as Array<Record<string, unknown>>).map((step) => step.actor)).toEqual([
      '巳蛇 · 新闻编辑部', '苍鳞 · 素材', '墨鳞 · 观点评论', '巳蛇 · 新闻编辑部', '墨鳞 · 观点评论',
      '墨鳞 · 观点评论', '墨鳞 · 观点评论', '巳蛇 · 新闻编辑部'
    ])
    expect((payload.steps as Array<Record<string, unknown>>).map((step) => step.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect((payload.steps as Array<Record<string, unknown>>).map((step) => step.name)).toEqual([
      '初判', '素材单', '三候选', '选观点', '开工卡', '逻辑大纲', '正文', '终审'
    ])
    expect(JSON.stringify((payload.steps as Array<Record<string, unknown>>).map((step) => step.name))).not.toContain('审卡与大纲')
    expect(JSON.stringify((payload.steps as Array<Record<string, unknown>>).map((step) => step.name))).not.toContain('审正文')
    expect(JSON.stringify((payload.steps as Array<Record<string, unknown>>).map((step) => step.name))).not.toContain('审标题')
    expect(String(final.title_params_json)).toContain('关于〈BTC 算力创新高〉的帖子')
    // 记录里能回查群 id（阶段 1 口径）。
    expect(JSON.parse(String(final.detail_ref_json))).toMatchObject({ roomId: 'room-1', newsItemId: 'news-1' })
    // 开工前 15 项：卡面 14 项来自写手的卡（含痛点/痒点/爽点），逻辑大纲取大纲那一段原文；键全在。
    const parsed = JSON.parse(String(final.payload_json)) as Record<string, unknown>
    expect(Object.keys(parsed.prep as Record<string, string>)).toHaveLength(15)
    expect((parsed.prep as Record<string, string>)['关键读数']).toContain('0.3%')
    expect((parsed.prep as Record<string, string>)['逻辑大纲']).toContain('① 判断')
    expect(parsed.review).toMatchObject({ verdict: '过', reason: '事实、数字、来源、逻辑、身份、合规、六段齐；标题成品且与正文一致' })
    // 交付即落库（2026-12-14）：结构化字段按**步名**写，不按序号。
    expect(parsed.schema).toBe(4)
    expect(parsed.plan).toEqual({ form: 'opinion-comment', writer: '墨鳞 · 观点评论', defaulted: false })
    expect(Object.keys(parsed.materialSheet as Record<string, unknown>)).toHaveLength(7)
    expect((parsed.materialSheet as Record<string, string>)['事实句']).toContain('算力创高')
    expect(Object.keys(parsed.outline as Record<string, unknown>)).toHaveLength(6)
    expect((parsed.outline as Record<string, string>)['判断']).toContain('还不到卖的时候')
    // 大纲只来自大纲那一步：绝不含正文。
    expect(JSON.stringify(parsed.outline)).not.toContain('稿'.repeat(10))
    expect(parsed.reviews).toMatchObject({
      final: { verdict: '过' }
    })
    // 留痕（用户 2026-12-14）：单级键 + 每棒原文与结构化字段 + 这一棒交过几次（回落也算一条）。
    expect(parsed.requestKey).toBe(String(final.work_key))
    expect(parsed.roomId).toBe('room-1')
    expect(typeof parsed.seconds).toBe('number')
    const steps = parsed.steps as Array<Record<string, unknown>>
    const fieldsAt = (index: number): Record<string, unknown> =>
      (steps[index]!.fields ?? {}) as Record<string, unknown>
    expect((fieldsAt(4)['prep'] as Record<string, string>)['素材']).toBe('BTC 算力创新高')
    expect((fieldsAt(5)['outline'] as Record<string, string>)['判断']).toContain('还不到卖的时候')
    expect(fieldsAt(7)['verdict']).toBe('过')
    expect(steps[7]!.submissions).toMatchObject([{ via: 'submit' }])
    // 群里用的名字与角色表同一份（名册同步后与 agent_entities.name 一致，不许出现两套显示）。
    const roleTitles = new Set(['巳蛇 · 新闻编辑部', '苍鳞 · 素材', '墨鳞 · 观点评论'])
    expect((parsed.members as string[]).every((name) => roleTitles.has(name))).toBe(true)
    expect(rooms.posts[0]).toContain(String((parsed.members as string[])[0]))
    // 上送的是**宿主自己的 bot id**（2026-12-14 真机：上送产品 agentId 会被判「至少两个 Bot」）。
    // 产品 agentId 只用于匹配，用例里的宿主 id 是 bot-* 这套。
    expect(rooms.createdMembers[0]).toEqual(expect.arrayContaining(['bot-snake']))
    expect(rooms.createdMembers[0]).not.toContain('bot-chief')
    // 建群时平台直接拉齐 8 棒流程成员（巳蛇 + 苍鳞 + 墨鳞）；小道童不参与 8 棒。
    expect(parsed.members).toHaveLength(3)
    expect(String(parsed.handover)).toContain('→')
    // 标题由写手在正文棒同次交：从【标题】成品行取，不从正文第一行切。
    expect((parsed.post as Record<string, string>).title).toBe('算力新高不是利好，是成本线在抬')
    // §9.34：成功收口默认成稿（ready），不自动发布/不推读者通道；delivery 记 awaiting-send。
    expect(publishDeliveries).toHaveLength(0)
    expect((JSON.parse(String(final.payload_json)) as Record<string, unknown>).delivery)
      .toMatchObject({ state: 'none', channel: 'phone', reason: 'awaiting-send' })
    expect(String((JSON.parse(String(final.payload_json)) as Record<string, unknown>).detail)).toContain('成稿')
  })

  it('候选池来源：seedCandidates 与 userRequest 原话进开场词与记录 payload，8 棒顺序不变', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read' })
    const seedCandidates = [
      {
        candidateId: 'cand-primary', pool: 'material' as const, role: 'primary' as const,
        title: '主素材标题', text: '主素材原文', url: 'https://example.com/a', userRequest: '用户原话：别写太猛'
      },
      { candidateId: 'cand-view', pool: 'view' as const, role: 'view' as const, text: '观点原文' }
    ]
    const result = await runner({
      title: material.title, body: material.body, source: 'quoted', seedCandidates
    })
    expect(result.ok, result.detail).toBe(true)
    expect(rooms.posts).toHaveLength(8)
    expect(rooms.posts[0]).toContain('本单从候选池挑出')
    expect(rooms.posts[0]).toContain('主素材原文')
    expect(rooms.posts[0]).toContain('用户原话：别写太猛')
    expect(rooms.posts[0]).toContain('观点原文')

    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect(payload.seedCandidates).toEqual(seedCandidates)
    expect((payload.steps as Array<Record<string, unknown>>).map((step) => step.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
  })

  it('观点主内容起单（§9.9）：originPool=view 不读申猴判读，开场词与三处步骤换观点话术，8 棒顺序不变', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read' })
    const seedCandidates = [{
      candidateId: 'view-cand', pool: 'view' as const, role: 'primary' as const,
      title: '@Cobie 的博主帖（观点）', text: '博主观点正文', url: 'https://x.com/Cobie/status/p1'
    }]
    const result = await runner({
      originPool: 'view', title: '@Cobie 的博主帖（观点）', body: '博主观点正文',
      url: 'https://x.com/Cobie/status/p1', source: 'external',
      publishedAt: '2026-12-24T01:00:00.000Z', seedCandidates
    })
    expect(result.ok, result.detail).toBe(true)
    const opening = businessOpeningOf(rooms.posts[0])
    expect(opening).toContain('把这条观点/争议素材写成一篇帖子（流量稿）。')
    expect(opening).toContain('素材（来自候选观点池，观点/争议素材；只当观点、不当事实与读数）：【@Cobie 的博主帖（观点）】')
    expect(opening).toContain('原帖发布时间：2026-12-24T01:00:00.000Z（原样）')
    expect(opening).toContain('主素材（观点）')
    expect(opening).toContain('本条主内容是观点/争议素材（非新闻），没有申猴新闻判读；观点只当观点、不当事实与读数；引用须带 @handle 与原帖链接')
    expect(opening).toContain('https://x.com/Cobie/status/p1')
    expect(opening).not.toContain('读不到申猴判读')
    expect(opening).not.toContain('事件发生时间')
    expect(opening).not.toContain('素材 id')
    expect(opening).not.toContain('来自新闻库')
    expect(opening).not.toContain('申猴判读（已落库')
    const notice = businessOpeningOf(rooms.notices[0])
    expect(notice).toContain('依据本单观点/争议素材与读者要求')
    expect(notice).not.toContain('依据申猴判读')
    expect(notice).toContain('基于本单观点/争议素材出 3 个观点')
    expect(notice).not.toContain('基于申猴判读')
    expect(notice).toContain('关键读数/事实依据须能指回原帖或外部来源，观点不能当读数')
    expect(notice).not.toContain('优先取申猴判读')

    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect(payload.seedCandidates).toEqual(seedCandidates)
    expect((payload.steps as Array<Record<string, unknown>>).map((step) => step.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect(payload.news).toMatchObject({
      itemId: '', title: '@Cobie 的博主帖（观点）', body: '博主观点正文',
      publishedAt: '2026-12-24T01:00:00.000Z', url: 'https://x.com/Cobie/status/p1', source: 'external'
    })
    expect(payload.judgement).toMatchObject({
      state: 'unavailable', source: 'candidate-view', itemId: '', reason: null,
      message: '本条主内容是观点/争议素材（非新闻），没有申猴新闻判读；观点只当观点、不当事实与读数；引用须带 @handle 与原帖链接',
      text: ''
    })
  })

  it('§9.14 gatedOrigin：已过 gate 候选第 0 棒只接初判（无「能/不能」也继续、不 refused），开场带初读结论块', async () => {
    const { db, store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[0] = '初判：要让读者带走的是成本抬升压价，钱上先别加仓；判断是成本抬升。'
    const rooms = fakeRooms(1, texts)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read' })
    const gateConclusion = {
      canWrite: 'writable' as const, validityKind: 'duration' as const, validityHours: 24,
      reason: '可写：成本线有数', scoreTotal: 70,
      scoreDims: { money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2 },
      decidedAt: 1_767_000_000_000
    }
    const seedCandidates = [{
      candidateId: 'cand-primary', pool: 'material' as const, role: 'primary' as const,
      title: material.title, text: material.body, gateConclusion
    }]
    const result = await runner({ title: material.title, body: material.body, source: 'quoted', seedCandidates })
    expect(result.ok, result.detail).toBe(true)
    const opening = businessOpeningOf(rooms.posts[0])
    expect(opening).toContain('巳蛇初读结论（已落库，原样，不再重判）')
    expect(opening).toContain('- 能不能写：可写')
    expect(opening).toContain('- 有效期：24 小时')
    expect(opening).toContain('- 评分：总分 70')
    expect(opening).toContain('- 理由：可写：成本线有数')
    expect(rooms.notices[0]).toContain('初判：本单主素材已通过巳蛇初读')
    expect(rooms.notices[0]).toContain('接初判')
    expect(rooms.posts.some((text) => text.startsWith('不写：'))).toBe(false)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect(payload.seedCandidates).toEqual(seedCandidates)
    expect((payload.steps as Array<Record<string, unknown>>).map((step) => step.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
  })

  it('§9.14 gatedOrigin：submit_delivery 用【初判】标记命中第 0 棒并落步（修 13:27 卡单）', async () => {
    const { db, store } = seededStore()
    let submitted: ReturnType<typeof submitGroupTaskDelivery> | undefined
    const rooms = fakeRooms(1, undefined, {
      manualSubmit: true,
      onProgress: (order) => {
        if (submitted !== undefined) return
        submitted = submitGroupTaskDelivery({
          workKey: order.workKey,
          step: stepNameOfMarker('【初判】')!,
          content: '【初判】\n接初判：本单主素材已通过巳蛇初读；判断是成本抬升压价。'
        })
      }
    })
    setGroupTaskRooms(rooms.client)
    const gateConclusion = {
      canWrite: 'writable' as const, validityKind: 'duration' as const, validityHours: 24,
      reason: '可写：成本线有数', scoreTotal: 70,
      scoreDims: { money: 2, figure: 2, drama: 2, timing: 3, evidence: 2, audience: 2 },
      decidedAt: 1_767_000_000_000
    }
    const seedCandidates = [{
      candidateId: 'cand-primary', pool: 'material' as const, role: 'primary' as const,
      title: material.title, text: material.body, gateConclusion
    }]
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read',
      deadlineMs: 200, pollMs: 20, stallMs: 200, hardLimitSeconds: 1
    })
    await runner({ title: material.title, body: material.body, source: 'quoted', seedCandidates })
    expect(submitted).toMatchObject({ ok: true, step: '初判' })
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const steps = payload.steps as Array<Record<string, unknown>>
    expect(steps[0]).toMatchObject({ index: 0, name: '初判' })
    expect(steps[0]!.submissions).toMatchObject([{ via: 'submit' }])
  })

  it('§9.14 频道 A 原始 seed：开场说「本单素材（频道读者提供，原样照用）」并省候选 id 行；无 gate 结论', async () => {
    const { store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read' })
    const seedCandidates = [{
      candidateId: 'channel:test-uuid', pool: 'material' as const, role: 'primary' as const,
      title: '频道素材标题', text: '频道素材正文', origin: 'channel' as const
    }]
    const result = await runner({ title: '频道素材标题', body: '频道素材正文', source: 'quoted', seedCandidates })
    expect(result.ok, result.detail).toBe(true)
    const opening = businessOpeningOf(rooms.posts[0])
    expect(opening).toContain('本单素材（频道读者提供，原样照用）：')
    expect(opening).toContain('【主素材】标题：频道素材标题')
    expect(opening).not.toContain('候选 id：channel:')
    expect(opening).not.toContain('巳蛇初读结论')
    expect(rooms.notices[0]).toContain('初判：先算事件时间距今多久')
  })

  it('§9.14 混合来源 seed：池候选 + 频道观点用中性标题；池行带候选 id、频道行省候选 id', async () => {
    const { store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read' })
    const seedCandidates = [
      {
        candidateId: 'cand-pool-hit', pool: 'material' as const, role: 'primary' as const,
        title: '池内素材', text: '池内素材正文',
        gateConclusion: { canWrite: 'writable' as const, validityKind: 'none' as const, reason: '可写', decidedAt: 1 }
      },
      {
        candidateId: 'channel:test-view', pool: 'view' as const, role: 'view' as const,
        title: '频道观点', text: '频道观点正文', origin: 'channel' as const
      }
    ]
    const result = await runner({ title: '池内素材', body: '池内素材正文', source: 'quoted', seedCandidates })
    expect(result.ok, result.detail).toBe(true)
    const opening = rooms.posts[0]!
    expect(opening).toContain('本单素材（候选池候选 + 频道读者提供）：')
    expect(opening).toContain('【主素材】候选 id：cand-pool-hit')
    expect(opening).not.toContain('候选 id：channel:test-view')
    expect(opening).toContain('【观点】标题：频道观点')
  })

  it('只给一个链接 → 照样建群跑，记录写 source: external，开场带「素材链接」让苍鳞去抓', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read' })
    const result = await runner({ title: '某条 X 帖', body: '', url: 'https://x.com/someone/status/42', source: 'external' })
    expect(result.ok, result.detail).toBe(true)
    expect(rooms.posts[0]).toContain('素材链接：https://x.com/someone/status/42')
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect(payload.news).toMatchObject({ source: 'external', url: 'https://x.com/someone/status/42' })
  })

  it('§9.31/§9.32 终审没等到不再按成稿发：正文与标题已交但没有终审 → 不发布、明确失败', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(1, DEFAULT_STEP_TEXTS.slice(0, 7))
    setGroupTaskRooms(rooms.client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material,
      deadlineMs: 300, pollMs: 20, stallMs: 400, hardLimitSeconds: 2,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('终审')
    expect(result.detail).not.toContain('审标题没等到，稿已按已通过的正文与标题发出')
    // 没等到终审 → 不兜底发布、不标已发、不推成功。
    expect(sent).toHaveLength(1)
    expect(String(((sent[0]!.rendered as Record<string, Record<string, unknown>>)['zh-CN']).body)).not.toContain('稿稿稿')
    expect(publishDeliveries).toHaveLength(0)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows.at(-1)!.status).toBe('failed')
  })

  it('§9.31/§9.32 12:08 单复现：正文棒只交计划话、没有成品标题、终审未交 → 不发布、failed，标题不拿正文首句顶替', async () => {
    const { db, store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[6] = `【正文】\n${'稿'.repeat(220)}\n收到，这一棒交【标题】：我会先按正文拟出三个候选，核对每个候选的汉字数，再选出最终两条标题。`
    setGroupTaskRooms(fakeRooms(1, texts.slice(0, 7)).client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material,
      deadlineMs: 300, pollMs: 20, stallMs: 400, hardLimitSeconds: 2,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(publishDeliveries).toHaveLength(0)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows.at(-1)!.status).toBe('failed')
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const post = payload.post as Record<string, unknown>
    expect(post.title).toBe('')
    expect(post.title).not.toBe('【正文】')
    expect(String(post.body)).toContain('稿'.repeat(20))
    expect(sent).toHaveLength(1)
    expect(String(((sent[0]!.rendered as Record<string, Record<string, unknown>>)['zh-CN']).body)).not.toContain('稿稿稿')
  })

  it('房间客户端没注册：如实回「未接线」，不建群、不写记录', async () => {
    const { db, store } = seededStore()
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('未接线')
    expectHumanFailureOf(result.detail)
    expect((db.prepare(`select count(*) as n from ${workLogPolicy.table}`).get() as Record<string, unknown>).n).toBe(0)
  })

  it('新闻库里没有可用原文：如实回，不编素材', async () => {
    const { store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    // dataDir 指向不存在的库 → 读口回 undefined。
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/definitely-no-news-db' })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('没有可用的素材')
    expectHumanFailureOf(result.detail)
  })
})

describe('plan 旧值映射（2026-12-14：写侧只写 form，旧三档由读侧映射，历史行不改写）', () => {
  it('新行认 form；旧行的快讯/深度/盘口一律映射成 opinion-comment；没有 plan＝字段未落', () => {
    expect(planFormOf({ plan: { form: 'opinion-comment', writer: '墨鳞 · 观点评论', defaulted: false } })).toBe('opinion-comment')
    for (const style of ['快讯', '深度', '盘口']) {
      expect(planFormOf({ plan: { style, writer: '青鳞 · 快讯', defaulted: false } })).toBe('opinion-comment')
    }
    expect(planFormOf({})).toBeUndefined()
    expect(planFormOf({ plan: null })).toBeUndefined()
    expect(planFormOf({ plan: { writer: '墨鳞 · 观点评论' } })).toBeNull()
  })
})

describe('开工卡里的「逻辑大纲」不许盖掉真大纲（2026-12-14 Chief：一格占位盖真数据）', () => {
  it('卡里写「逻辑大纲：见第 5 步」＋大纲步有真六段 → prep 取真六段，并记 prep-outline-from-card-ignored', async () => {
    const { db, store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    // 产品经理为防被判缺项，在卡里给了占位（508b5c212）。
    texts[4] = `${texts[4]!}\n逻辑大纲：见第 5 步`
    setGroupTaskRooms(fakeRooms(1, texts).client)
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material,
      log: (level, event, fields) => { void level; logs.push({ event, fields }) }
    })
    const result = await runner()
    expect(result.ok, result.detail).toBe(true)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const prep = payload.prep as Record<string, string | null>
    expect(prep['逻辑大纲']).toContain('① 判断')
    expect(prep['逻辑大纲']).not.toContain('见第 5 步')
    expect(logs.map((entry) => entry.event)).toContain('prep-outline-from-card-ignored')
    // 顺带守住：体裁（第 12 项）、简报与新增的痛点按行首项名收。
    expect(prep['体裁']).toBe('观点评论')
    expect(prep['简报']).toBe('一页纸')
    expect(prep['痛点']).toBe('怕成本线一到就被迫减仓')
  })

  it('卡里只有占位、大纲那一步也没有 → 该键 null（这单没记），不拿占位凑', () => {
    const both = prepOfCardAndOutline('素材：X\n逻辑大纲：见第 5 步', '')
    expect(both.prep['逻辑大纲']).toBeNull()
    expect(both.cardOutlineIgnored).toBe('见第 5 步')
    // 卡里没这一行：不记「忽略」，大纲那一步有就照收。
    const none = prepOfCardAndOutline('素材：X', '① 判断：偏空')
    expect(none.cardOutlineIgnored).toBeNull()
    expect(none.prep['逻辑大纲']).toBe('① 判断：偏空')
  })
})

describe('一只写手（用户 2026-12-14：观点评论专门给一个人写，取消三档）', () => {
  /** 写手那五步：三候选 / 开工卡 14 项 / 大纲 / 正文 / 标题。 */
  const WRITER_STEPS: readonly number[] = [2, 4, 5, 6]

  const payloadOfLast = (db: DatabaseSync): Record<string, unknown> => {
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    return JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
  }

  it('五步写手都是同一只（墨鳞 · 观点评论），记录里 plan.form 是稳定 key', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const result = await createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })()
    expect(result.ok, result.detail).toBe(true)
    const steps = payloadOfLast(db).steps as Array<Record<string, unknown>>
    for (const index of WRITER_STEPS) expect(steps[index]!.actor).toBe('墨鳞 · 观点评论')
    // 存稳定 key，不存中文名；旧行的「快讯／深度／盘口」由读侧映射，写侧不再产生。
    expect(payloadOfLast(db).plan).toEqual({ form: 'opinion-comment', writer: '墨鳞 · 观点评论', defaulted: false })
  })

  it('公告与开场不再出现「快讯／深度／盘口」字样', async () => {
    const { store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    await createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })()
    const words = ['快讯', '深度', '盘口']
    const opening = businessOpeningOf(rooms.posts[0])
    const notice = businessOpeningOf(rooms.notices[0])
    for (const word of words) {
      expect(notice).not.toContain(word)
      expect(opening).not.toContain(word)
    }
  })

  it('旁听者（青鳞）在写手那一步抢话：不算那一棒，只有固定写手开口才算', async () => {
    const { db, store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[2] = '三候选：\n1 成本线在抬｜理由：单位成本曲线抬升\n2 价格背离｜理由：持仓背离\n3 同业扩产｜理由：扩产'
    setGroupTaskRooms(fakeRooms(1, texts, undefined, undefined, STEP_SPEAKERS, [
      { at: 2, speaker: QINGLIN_SPEAKER, text: '三候选：我旁听，先替它说三条（1 算力 2 成本 3 价格）' }
    ]).client)
    const result = await createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })()
    expect(result.ok, result.detail).toBe(true)
    const steps = payloadOfLast(db).steps as Array<Record<string, unknown>>
    // 候选那一步记的是固定写手的原文，不是旁听抢的那句。
    expect(steps[2]!.actor).toBe('墨鳞 · 观点评论')
    expect(String(steps[2]!.data)).toContain('成本线在抬')
  })
})


describe('发布回执改判（2026-12-13 真机：记录说失败，稿其实 21:34 已发出）', () => {
  it('群里报了 PUBLISHED:ok / status=sent 就认，别拿「每人说过一次」当判据', () => {
    const steps = [
      { at: '2026-12-13T13:30:00.000Z', actor: '白鳞 · 选题', data: '选题判断：值得写，理由是……' },
      { at: '2026-12-13T13:33:00.000Z', actor: '青鳞 · 快讯', data: '【正文】……' },
      { at: '2026-12-13T13:34:00.000Z', actor: '巳蛇 · 新闻编辑部', data: '已发出：21:34，status=sent。正文逐字用的就是你这一版。' }
    ]
    const receipt = publishedReceiptOf(steps)
    expect(receipt).toBeDefined()
    expect(receipt!.line).toContain('status=sent')
    // 没有回执的那几行不算发出去。
    expect(publishedReceiptOf([{ at: '2026-12-13T13:30:00.000Z', actor: '白鳞 · 选题', data: '选题判断：值得写' }])).toBeUndefined()
  })
})

describe('结算判据：审稿结论怎么算结算（2026-12-13 真机：打回不算做完）', () => {
  it('结论后面带括注（「过（第 2 次审）」）也算过：剥括注再判，不猜', () => {
    // 2026-12-14 真机：巳蛇写「结论：过（第 2 次审）」，旧判据只认整词「过」，把成稿判成失败。
    const verdict = reviewVerdictOf('【审正文】\n结论：过（第 2 次审）\n\n改后第 1 段已按意见并进段末。')
    expect(verdict.final).toBe(true)
    expect(verdict.reason).toBe('过')
    expect(reviewVerdictOf('结论：发 (第 3 轮)').final).toBe(true)
    // 括注在中间、或后面还有话：不是「一句结论」，不猜。
    expect(reviewVerdictOf('结论：过（第 2 次审）但还要改标题').final).toBe(false)
  })

  it('发/不发/不继续 = 结算；打回/改 = 没结算；没写结论 = 没结算（不猜）', () => {
    expect(reviewVerdictOf('结论：发\n理由：三点齐').final).toBe(true)
    expect(reviewVerdictOf('结论：不发\n理由：不可发').final).toBe(true)
    expect(reviewVerdictOf('结论：不继续').final).toBe(true)
    const revision = reviewVerdictOf('结论：不过：改三处')
    expect(revision.final).toBe(false)
    expect(revision.reason).toContain('打回')
    expect(reviewVerdictOf('我看还行，等稿').final).toBe(false)
    expect(reviewVerdictOf('正文过了，已派墨鳞出标题。')).toMatchObject({ final: true })
    expect(reviewVerdictOf('审标题：过了。')).toMatchObject({ final: true })
    expect(reviewVerdictOf('正文还不过，改第 2 处')).toMatchObject({ final: false })
  })
})

describe('收口结论不许被重算覆盖（2026-12-14 真机：上报 succeeded 又被写成 failed）', () => {
  it('上报 succeeded（收口那一刻的结论）压过事后重算的自动判据', () => {
    // 库里同一毫秒一条 succeeded（收口）、一条 failed（记送达时重算自动判据，且判据不认「过（第 2 次审）」）。
    const final = finalAfterRunOf({
      settled: { status: 'succeeded', detail: '本单完成：卧槽，BitMart 三选一方案被法院叫停，钱还卡着', push: { title: '', body: '' } },
      auto: { status: 'failed', summary: '审正文没写清「发 / 不发」，流程停在这一步（审稿人：巳蛇 · 新闻编辑部）' }
    })
    expect(final.status).toBe('succeeded')
    expect(final.summary).toContain('本单完成')
    // 驳回同样以收口那刻为准：不许被自动判据改成失败。
    expect(finalAfterRunOf({
      settled: { status: 'refused', detail: '不写：事件已过时效', push: { title: '', body: '不写：事件已过时效' } },
      auto: { status: 'failed', summary: '卡在…' }
    }).status).toBe('refused')
    // 运行时早退、根本没走到收口：才用自动判据。
    expect(finalAfterRunOf({ settled: undefined, auto: { status: 'failed', summary: '建群失败：x' } }))
      .toMatchObject({ status: 'failed', summary: '建群失败：x' })
  })
})

describe('§9.32 写手生成前规则 + 终审只审对错（交付要求）', () => {
  it('四棒写手交付要求都写清 plain-speech 与「生成前先看什么能写什么不能写」；正文同次交成品标题；终审只审对错', async () => {
    const { store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    await runner()
    const notice = rooms.notices[0] ?? ''
    // 四棒写手；每棒都带「说人话」与生成前自查清单。
    expect((notice.match(/plain-speech/gu) ?? []).length).toBeGreaterThanOrEqual(4)
    for (const step of ['三候选', '开工卡', '逻辑大纲', '正文']) {
      const line = notice.split('\n').find((candidate) => candidate.includes(`交 ${step}`))
      expect(line, step).toBeDefined()
      expect(line, step).toContain('plain-speech')
      expect(line, step).toContain('生成前先看')
    }
    const bodyLine = notice.split('\n').find((candidate) => candidate.includes('交 正文'))
    expect(bodyLine).toContain('fields.title')
    expect(bodyLine).toContain('【标题】')
    expect(notice).not.toContain('交 标题：')
    const reviewLine = notice.split('\n').find((candidate) => candidate.includes('交 终审'))
    expect(reviewLine).toBeDefined()
    expect(reviewLine).toContain('只审对错')
    expect(reviewLine).toContain('不审风格')
    expect(notice).not.toContain('交 审正文')
    expect(notice).not.toContain('交 审标题')
    expect(notice).not.toContain('交 审卡与大纲')
    expect(notice).toContain('说人话')
  })
})

describe('生成帖子：成稿收口', () => {
  it('成功收口默认成稿：不自动发布、不推读者通道，记录 delivery=awaiting-send', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok, result.detail).toBe(true)
    expect(result.detail).toContain('成稿')
    expect(publishDeliveries).toHaveLength(0)
    expect(sent).toHaveLength(0)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows.at(-1)!.status).toBe('succeeded')
    const last = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect(last.delivery).toMatchObject({ state: 'none', channel: 'phone', reason: 'awaiting-send' })
    expect(String(last.detail)).toContain('成稿')
  })

  it('发布端口与通知失败都不影响成稿收口（不再自动发布、不推失败）', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    setPublishChannelPostPorts({ deliver: async () => ({ status: 'failed' as const, at: 1_000 }) })
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>); throw new Error('channel-down') }
    })
    const result = await runner()
    expect(result.ok).toBe(true)
    expect(publishDeliveries).toHaveLength(0)
    expect(sent).toHaveLength(0)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows.at(-1)!.status).toBe('succeeded')
    const last = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect(last.delivery).toMatchObject({ state: 'none', channel: 'phone', reason: 'awaiting-send' })
  })
})

describe('生成帖子：终态判据归业务（2026-12-13 真机教训）', () => {
  it('写手那一步只给过程话、没有稿：终态 failed、detail 写「卡在 墨鳞 · 观点评论（正文）」、手机推卡点不推那段话', async () => {
    const { db, store } = seededStore()
    const processTalk = '稿子还没到我手上。这一棒我只定标准：素材是厂商自述，没有损失数字，也没有可指时间窗的资产读数。'
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[6] = processTalk
    setGroupTaskRooms(fakeRooms(1, texts.slice(0, 7)).client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material,
      // 内容不够时运行时不再立刻收口（2026-12-13）：用注入的短预算，不跑 180 秒真时间。
      deadlineMs: 300,
      pollMs: 20,
      stallMs: 400,
      hardLimitSeconds: 1,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('墨鳞')
    // 卡点写中文步骤名（用户 2026-12-14：不写「第 N 棒」）。
    expect(result.detail).toContain('正文')
    expectHumanFailureOf(result.detail)

    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows.at(-1)!.status).toBe('failed')
    expect(sent).toHaveLength(1)
    const body = String(((sent[0]!.rendered as Record<string, Record<string, unknown>>)['zh-CN']).body)
    expect(body).toContain('正文')
    expect(body).not.toContain('我只定标准')
  })
})

describe('第 ⓪ 步取申猴判读（2026-12-13：只读落库，不现问、不编）', () => {
  it('无 id：记录写「没有 item id，暂无法取细判读」，不拿别的条目凑', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read',
      // 没有 id、也没有发布时间（有发布时间会先走「标题＋时间」那一档，见下面那组用例）。
      material: { ...material, itemId: '', publishedAt: '' }
    })
    await runner()
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const judgement = payload.judgement as Record<string, unknown>
    expect(judgement.state).toBe('unavailable')
    expect(String(judgement.message)).toContain('没有 item id')
    expect(judgement.source).toBe('get_news_material')
    // 状态不许自由文本：原因码四值固定，整句原话另存 message。
    expect(judgement.reason).toBe('no-item-id')
  })

  it('细判读没生成 → 用评分判定兜底并标注「细判读未生成，用的是评分判定」', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postgen-judge-'))
    const newsDb = openSqliteDatabase(join(dir, 'intelligence-news-sentiment.sqlite'))
    newsDb.exec('create table news_sentiment (item_id text primary key, polarity text, confidence real, reason_text text, why text, fact_text text, evidence_quote text)')
    newsDb.prepare('insert into news_sentiment values (?, ?, ?, ?, ?, ?, ?)').run(
      'news-1', 'bearish', 0.7, '成本抬升压价', '算力创新高压成本', '算力 1,050 EH/s', '原句引用'
    )
    newsDb.close()
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: dir, material })
    await runner()
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const judgement = payload.judgement as Record<string, unknown>
    expect(judgement.state).toBe('available')
    expect(judgement.fallback).toBe(true)
    expect(String(judgement.text)).toContain('细判读未生成，用的是评分判定')
    expect(String(judgement.text)).toContain('偏空')
    expect(String(judgement.text)).not.toContain('申猴没判')
    expect(judgement.reason).toBeNull()
  })

  it('有 id 但库读不到：写「读不到申猴判读：…」，不许写成「没有这条素材」', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/definitely-no-news-db', material })
    await runner()
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const judgement = payload.judgement as Record<string, unknown>
    expect(judgement.state).toBe('unavailable')
    expect(String(judgement.message)).toContain('读不到申猴判读')
    expect(String(judgement.message)).not.toBe('没有这条素材')
    expect(judgement.reason).toBe('read-failed')
  })
})

describe('时效（用户 2026-12-14：2026 年 1 月的旧闻直接驳回）', () => {
  it('素材没有发布时间：开场写「事件时间：没取到」，不编一个时间', async () => {
    const { store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material: { ...material, publishedAt: '' } })
    await runner()
    expect(rooms.posts[0]).toContain('事件发生时间：没取到')
  })

  it('初判驳回照旧：refused、群里一句「不写：」，不推稿（时效驳回走同一条路）', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(1, ['初判：不能：事件已过时效（2026-01-10 距今 340 天）'])
    setGroupTaskRooms(rooms.client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material, deadlineMs: 300, pollMs: 20,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok).toBe(true)
    expect(result.detail).toContain('驳回')
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows.at(-1)!.status).toBe('refused')
    // 驳回不推稿：推的是「不写：<原因>」这一句（delivered=false），不是帖子。
    expect(sent).toHaveLength(1)
    expect(String(((sent[0]!.rendered as Record<string, Record<string, unknown>>)['zh-CN']).body)).toContain('事件已过时效')
  })
})

describe('殿按钮那条路也先判时效（用户 2026-12-14：不许建出空群）', () => {
  it('事件过时效 → 零建群、写一条 refused、detail 带日期与天数', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    // 假钟：时效判据与记录时刻都取这个「现在」（原来用真实今天，天数每天变，是一条定时炸弹）。
    const NOW = '2026-12-15T00:00:00.000Z'
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', now: () => new Date(NOW) })
    const result = await runner({ title: '旧闻', body: '事件发生时间：2026-01-10\nA Trezor user lost...', source: 'quoted' })
    expect(result.ok).toBe(true)
    expect(result.detail).toContain('事件已过时效')
    // 期望值按同一组日期现算，不写死数字：换掉 NOW 也照样对。
    const expectedDays = Math.floor((Date.parse(NOW) - Date.parse('2026-01-10')) / 86_400_000)
    expect(result.detail).toBe(`第 ① 步驳回：不写（事件已过时效（2026-01-10 距今 ${expectedDays} 天））`)
    expect(rooms.created).toHaveLength(0) // 零建群
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows.at(-1)!.status).toBe('refused')
  })

  it('事件时间认不出 → 不阻断，照常建群（时效未判）', async () => {
    const { store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read' })
    const result = await runner({ title: '没有日期', body: '一段没有任何日期的正文', source: 'quoted' })
    expect(result.ok, result.detail).toBe(true)
    expect(rooms.created).toHaveLength(1)
  })
})

describe('第 ① 步驳回（2026-12-13 用户定：判不能出就到此为止）', () => {
  it('初判不能 → 终态 refused、群里一句「不写：原因」、只有第 ① 步、不推稿', async () => {
    const { db, store } = seededStore()
    // 初判是第 ⓪ 步：判「不能」就到此为止，素材那一步都不用跑。
    const rooms = fakeRooms(1, ['初判：不能，素材没有原文，也没有可核的数。'])
    setGroupTaskRooms(rooms.client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material,
      deadlineMs: 300,
      pollMs: 20,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    // 驳回是合格决定：不算失败。
    expect(result.ok).toBe(true)
    expect(result.detail).toContain('不写')
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows.at(-1)!.status).toBe('refused')
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    // 只有第 ⓪ 步这一条，后面每一步都没跑。
    expect((payload.steps as Array<Record<string, unknown>>).length).toBe(1)
    // 群里立刻说一句「不写：<原因>」（开场之外）。
    expect(rooms.posts.some((text) => text.startsWith('不写：'))).toBe(true)
    // 只推一条、且推的是驳回原因（不是稿）。
    expect(sent).toHaveLength(1)
    const body = String(((sent[0]!.rendered as Record<string, Record<string, unknown>>)['zh-CN']).body)
    expect(body).toContain('不写')
    expect(body).not.toContain('稿'.repeat(20))
  })
})

describe('终审退回（§9.50 多轮：8 棒一律回正文棒 6，最多退回改稿 3 轮）', () => {
  /** 脚本化多轮终审：round 从 0 起；正文每轮同次重交正文+标题。 */
  const scriptedFinalRooms = (
    verdictAt: (round: number) => string,
    hook?: {
      onDelivery?: (step: string, content: string) => void
      afterDelivery?: (step: string, content: string) => Promise<void> | void
    }
  ): HostRoomClient => {
    let finalRoundsDone = 0
    let bodySubmittedFor = -1
    let finalSubmittedFor = -1
    const prefixDelivered = new Set<number>()
    return {
      createRoom: async (input) => ({ ok: true, value: { roomId: 'room-scripted', name: input.name } }),
      updateRoom: async (input) => ({ ok: true, value: { roomId: input.roomId, name: 'x', notice: input.notice ?? '' } }),
      postMessage: async () => ({ ok: true, value: null }),
      roomIdByName: async () => ({ ok: true, value: null }),
      readState: async () => ({ ok: true, value: { bots: BOTS.map((bot) => ({ ...bot })) } }),
      progress: async () => {
        const order = runningGroupTaskOrders().filter((entry) => entry.workKey.startsWith('postgen:')).at(-1)
        if (order === undefined) return { ok: true as const, value: [] }
        const stepIndex = order.stepNames.indexOf(order.currentStep)
        const send = async (content: string): Promise<void> => {
          hook?.onDelivery?.(order.currentStep, content)
          submitGroupTaskDelivery({ workKey: order.workKey, step: order.currentStep, content })
          await hook?.afterDelivery?.(order.currentStep, content)
        }
        if (stepIndex >= 0 && stepIndex <= 5) {
          if (!prefixDelivered.has(stepIndex)) {
            prefixDelivered.add(stepIndex)
            await send(DEFAULT_STEP_TEXTS[stepIndex]!)
          }
        } else if (stepIndex === 6) {
          const bodyVersion = finalRoundsDone + 1
          if (bodySubmittedFor !== bodyVersion) {
            bodySubmittedFor = bodyVersion
            await send(`【标题】标题第${String(bodyVersion)}版\n【正文】\n${'改'.repeat(220)}`)
          }
        } else if (stepIndex === 7 && finalSubmittedFor !== finalRoundsDone) {
          const round = finalRoundsDone
          finalSubmittedFor = round
          finalRoundsDone = round + 1
          await send(`【终审】\n结论：${verdictAt(round)}\n理由：第${String(round + 1)}次终审`)
        }
        return { ok: true as const, value: [] }
      }
    }
  }

  it('终审不过：改正文第 2 处 → 退回正文棒（回 6）重交正文+标题，复审一轮后成；rounds 写实际第 2 轮', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(scriptedFinalRooms((round) => round === 0 ? '不过：改正文第 2 处' : '过'))
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material, deadlineMs: 2_000, pollMs: 20 })
    const result = await runner()
    expect(result.ok, result.detail).toBe(true)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect((payload.post as Record<string, string>).body).toContain('改'.repeat(200))
    expect((payload.post as Record<string, string>).title).toBe('标题第2版')
    expect((payload.reviews as Record<string, Record<string, unknown>>).final!.rounds).toBe(2)
    expect((payload.review as Record<string, unknown>).rounds).toBe(2)
    expect(String(payload.detail)).not.toContain('不过')
  })

  it('终审不过：改标题 → 8 棒也退回正文棒（回 6）同次重交正文+标题，复审过才成', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(scriptedFinalRooms((round) => round === 0 ? '不过：改标题' : '过'))
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material, deadlineMs: 2_000, pollMs: 20 })
    const result = await runner()
    expect(result.ok, result.detail).toBe(true)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    // 8 棒改标题也回正文棒 6；标题取写手第二次同次交的那句（终审没改标题，只判过）。
    expect((payload.post as Record<string, string>).title).toBe('标题第2版')
    expect((payload.reviews as Record<string, Record<string, unknown>>).final!.rounds).toBe(2)
    expect(String(payload.detail)).not.toContain('不过')
  })

  it('退回改稿 3 轮后第 4 次终审通过：成功收口，reviews.final.rounds 写实际第 4 轮', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(scriptedFinalRooms((round) => round < 3 ? '不过：改正文第 2 处' : '过'))
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material, deadlineMs: 2_000, pollMs: 20 })
    const result = await runner()
    expect(result.ok, result.detail).toBe(true)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect(String((payload.post as Record<string, string>).body)).toContain('改'.repeat(200))
    expect((payload.reviews as Record<string, Record<string, unknown>>).final!.rounds).toBe(4)
    expect((payload.review as Record<string, unknown>).rounds).toBe(4)
  })

  it('退回改稿 3 轮后第 4 次终审仍不过：才终局 failed，detail 具名轮次/原因/审稿人，且只推一次失败', async () => {
    const { db, store } = seededStore()
    const sent: Array<Record<string, unknown>> = []
    setGroupTaskRooms(scriptedFinalRooms(() => '不过：打回，还是正文第 2 处'))
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material, deadlineMs: 2_000, pollMs: 20,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    expect(result.detail).toContain('终审退回改稿 3 轮后仍未通过')
    expect(result.detail).toContain('打回')
    expect(result.detail).toContain('审稿人：')
    expect(result.detail).toContain('巳蛇')
    expectHumanFailureOf(result.detail)
    expect(sent).toHaveLength(1)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows.at(-1)!.status).toBe('failed')
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect(String(payload.detail)).toContain('终审退回改稿 3 轮后仍未通过')
    expect((payload.reviews as Record<string, Record<string, unknown>>).final!.rounds).toBe(4)
  })

  it('同轮终审不过后误报 failed：平台按 redoPending 拒收 redo-pending，不关单不写失败；改稿重审过', async () => {
    const { store } = seededStore()
    const reportTool = createReportFinishedTool({})
    let reportResult: Awaited<ReturnType<typeof reportTool.call>> | undefined
    let reported = false
    setGroupTaskRooms(scriptedFinalRooms((round) => round === 0 ? '不过：改正文第 2 处' : '过', {
      afterDelivery: async (step, content) => {
        if (step !== '终审' || reported || !content.includes('不过')) return
        reported = true
        const order = runningGroupTaskOrders().filter((entry) => entry.workKey.startsWith('postgen:')).at(-1)
        if (order === undefined) return
        reportResult = await reportTool.call({
          status: 'failed', detail: '终审不过误报', order: order.workKey, reportedBy: '巳蛇 · 新闻编辑部'
        })
      }
    }))
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material, deadlineMs: 2_000, pollMs: 20 })
    const result = await runner()
    expect(result.ok, result.detail).toBe(true)
    expect(reportResult?.isError).toBe(true)
    expect(reportResult?.structuredContent as Record<string, unknown>).toMatchObject({
      ok: false, reason: 'redo-pending', redo: { stepIndex: 6, stepName: '正文' }
    })
    expect(reportResult?.structuredContent as Record<string, unknown>).toMatchObject({ redo: { reason: expect.stringContaining('打回') } })
  })
})

describe('开工卡关键项缺结论（2026-12-13：不许编、不许进写手那一步）', () => {
  it('写手的卡缺「体裁」→ 先记 prep-incomplete 并等补齐，不再因此判死整单', async () => {
    // 用户 2026-12-15：少一项不该判死；只有真交不上/兜底上限才失败。
    const { store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[4] = texts[4]!.split('\n').filter((line) => !line.startsWith('体裁：')).join('\n')
    setGroupTaskRooms(fakeRooms(1, texts).client)
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material,
      deadlineMs: 300,
      pollMs: 20,
      stallMs: 400,
      // 只为让用例结束：到兜底上限才收口（真实生产按 POSTGEN_HARD_LIMIT_SECONDS）。
      hardLimitSeconds: 2,
      log: (level, event, fields) => { void level; logs.push({ event, fields }) }
    })
    const result = await runner()
    // 不再出现「缺 X，没进写手那一步」这种因格式缺项直接判死的终态。
    expect(result.detail).not.toContain('没进写手那一步')
    const incomplete = logs.filter((entry) => entry.event === 'prep-incomplete')
    expect(incomplete.length).toBeGreaterThan(0)
    expect(String(incomplete[0]!.fields?.missing)).toContain('体裁')
  })
})

describe('§9.23 开工卡论证多行不缩进不误判缺项 + 已发布终态成功', () => {
  it('缺项但正文/标题已交（写作阶段已开始）→ 不再退回开工卡清空步骤，按已有成稿成功收口', async () => {
    const { store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[4] = texts[4]!.split('\n').filter((line) => !line.startsWith('论证：')).join('\n')
    setGroupTaskRooms(fakeRooms(1, texts).client)
    const logs: Array<{ event: string }> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material,
      deadlineMs: 300, pollMs: 20, stallMs: 400, hardLimitSeconds: 2,
      log: (level, event) => { void level; logs.push({ event }) }
    })
    const result = await runner()
    expect(result.ok).toBe(true)
    expect(result.detail).not.toContain('上报成功但没有成稿')
    expect(logs.some((entry) => entry.event === 'prep-incomplete')).toBe(true)
    expect(logs.some((entry) => entry.event === 'post-generation-finished')).toBe(true)
  })

  it('开工卡论证换行①②③不缩进 + 走完终审 → 成功收口，不出现 prep-incomplete / redo', async () => {
    const { store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[4] = texts[4]!.replace('论证：成本抬升压制抛压', '论证：\n① 成本抬升压制抛压\n② 矿工成本线抬高\n③ 价格还没反映')
    const rooms = fakeRooms(1, texts)
    setGroupTaskRooms(rooms.client)
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material,
      log: (level, event, fields) => { void level; logs.push({ event, ...(fields === undefined ? {} : { fields }) }) }
    })
    const result = await runner()
    expect(result.ok).toBe(true)
    // 显式提交一棒一棒推进时，第 5 棒「逻辑大纲」到达前会有一瞬只在等它；不算开工卡缺项。
    const realIncomplete = logs.filter((entry) => entry.event === 'prep-incomplete'
      && !(Array.isArray(entry.fields?.missing) && entry.fields.missing.length === 1 && entry.fields.missing[0] === '逻辑大纲'))
    expect(realIncomplete).toHaveLength(0)
    expect(result.detail).not.toContain('上报成功但没有成稿')
  })

})

describe('§9.27 最近已发跨篇上下文注入', () => {
  it('开单取一次 recentPublished 放进群开场（判读后、派活前）；块含实样与别重复提示', async () => {
    const { store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const limits: number[] = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material,
      recentPublished: (limit) => {
        limits.push(limit)
        return [{
          title: '旧标题', firstSentence: '旧首句。', lastSentence: '旧末句。',
          emojis: ['😅'], excerpt: '旧摘录'
        }]
      }
    })
    const result = await runner()
    expect(result.ok).toBe(true)
    expect(limits).toEqual([5])
    expect(rooms.posts[0]).toContain('【最近已发（最近 1 篇，只作「别重复」的参考，不是本单事实、别照抄）】')
    expect(rooms.posts[0]).toContain('1. 标题：旧标题 ｜首句：旧首句。 ｜末句：旧末句。 ｜表情：😅 ｜正文摘录：旧摘录')
    expect(rooms.posts[0]).toContain('别复用同一种固定感叹开头、金句/对仗结尾、同一个口头禅、同位置每篇挂表情')
    expect(rooms.posts[0].indexOf('【最近已发')).toBeGreaterThan(rooms.posts[0].indexOf('申猴判读'))
    expect(rooms.posts[0].indexOf('【最近已发')).toBeLessThan(rooms.posts[0].indexOf('本单规则读法'))
  })

  it('recentPublished 读取抛错 → 只 warn、整块不出现、照常建群完成', async () => {
    const { store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const logs: Array<{ event: string }> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material,
      recentPublished: () => { throw new Error('db locked') },
      log: (_level, event) => { logs.push({ event }) }
    })
    const result = await runner()
    expect(result.ok).toBe(true)
    expect(rooms.posts[0]).not.toContain('最近已发')
    expect(rooms.posts[0]).not.toContain('最近没有帖子')
    expect(logs.some((entry) => entry.event === 'recent-published-read-failed')).toBe(true)
  })
})

describe('新增的动笔前三项（2026-12-15 用户「开工吧」）', () => {
  it('卡里缺「爽点」→ 缺项里点名爽点，但不因此判死', async () => {
    const { store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[4] = texts[4]!.split('\n').filter((line) => !line.startsWith('爽点：')).join('\n')
    setGroupTaskRooms(fakeRooms(1, texts).client)
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const runner = createPostGenerationRunner({
      workLog: store,
      dataDir: '/tmp/never-read',
      material,
      deadlineMs: 300,
      pollMs: 20,
      stallMs: 400,
      hardLimitSeconds: 2,
      log: (level, event, fields) => { void level; logs.push({ event, fields }) }
    })
    const result = await runner()
    expect(result.detail).not.toContain('没进写手那一步')
    const incomplete = logs.filter((entry) => entry.event === 'prep-incomplete')
    expect(String(incomplete.at(-1)?.fields?.missing)).toContain('爽点')
  })
})

describe('建群这一环（2026-12-13 真机 22:05：同名群被拒 → 0 秒失败还嫁祸给白鳞）', () => {
  it('① 同一标题连跑两次都能建出群：群名第三段带本次时刻', async () => {
    const names: string[] = []
    const { client } = fakeRooms(1)
    const recording = {
      ...client,
      createRoom: async (input: Parameters<typeof client.createRoom>[0]) => {
        names.push(input.name)
        return { ok: true as const, value: { roomId: `room-${String(names.length)}`, name: input.name } }
      }
    }
    setGroupTaskRooms(recording)
    const { store } = seededStore()
    const first = await createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })()
    setGroupTaskRooms(recording)
    const second = await createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })()
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(names).toHaveLength(2)
    // 时刻由运行时统一补（用户 2026-12-13）：三段格式不变，第三段末尾一个时刻，业务侧不再自己拼。
    expect(names[0]).toMatch(/^巳蛇 · 生成帖子 · .+ [0-9]{2}:[0-9]{2}:[0-9]{2}$/u)
    // 只出现一个时刻（业务拼一次 + 运行时再拼一次就会出现两个）。
    expect(names[0]!.match(/[0-9]{2}:[0-9]{2}:[0-9]{2}/gu)).toHaveLength(1)
  })

  it('② 建群被拒：detail 说真话（建群失败 + 宿主原话），不许改写成「卡在第 1 棒」', async () => {
    const { db, store } = seededStore()
    const host = 'create-room-refused: bot/refused · Another group chat is already called "巳蛇 · 生成帖子 · 某帖"'
    setGroupTaskRooms(fakeRooms(1, undefined, { createReason: host }).client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    expect(result.ok).toBe(false)
    // 原因在句首（用户 2026-12-14）：读者第一眼看到的是「为什么」，不是「卡在谁」。
    expect(result.detail.startsWith('建群失败')).toBe(true)
    expect(result.detail).toContain('Another group chat is already called')
    expectHumanFailureOf(result.detail)
    expect(result.detail).not.toContain('第 1 棒')
    expect(result.detail).not.toContain('没交选题判断')

    // ③ 只写一版（不再补一条送达版本），推送正文是真实原因。
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows).toHaveLength(1)
    expect(rows[0]!.status).toBe('failed')
    expect(sent).toHaveLength(1)
    const body = String(((sent[0]!.rendered as Record<string, Record<string, unknown>>)['zh-CN']).body)
    expect(body).toContain('建群失败')
    expect(body).toContain('Another group chat is already called')
    expect(body).not.toContain('第 1 棒')
    expect(body).not.toContain('create-room-refused')
  })
})

describe('频道传来被截断的引用，但带素材 id（2026-12-14 真机）', () => {
  const newsDbWith = (itemId: string, title: string, body: string): DatabaseSync => {
    const db = new DatabaseSync(':memory:')
    db.exec(`
      create table news_document (
        item_id text primary key, source_id text not null, url text not null, fetched_at text not null,
        body_text text, body_chars integer not null, body_source text, state text not null
      );
      create table news_sentiment (
        item_id text not null, source_id text not null, published_at text not null, scored_at text not null,
        polarity text not null, strength integer, confidence integer not null, symbols_json text not null,
        reason_code text not null, engine text not null, caveats_json text not null, title text
      );
    `)
    db.prepare(`insert into news_document values (?, 'news', 'https://example.com/a', '2026-12-13T00:00:00.000Z', ?, ?, 'article', 'available')`)
      .run(itemId, body, body.length)
    db.prepare(`insert into news_sentiment values (?, 'news', '2026-12-13T16:03:10.107Z', '2026-12-13T16:05:00.000Z', 'neutral', 3, 60, '[]', 'news/scored', 'model', '[]', ?)`)
      .run(itemId, title)
    return db
  }

  it('③⑤ 有 id → 标题与正文来自库里的全文；记录里 news 的 itemId/title 有值', async () => {
    const { db: workDb, store } = seededStore()
    const fullBody = '完整正文'.repeat(120)
    const newsDb = newsDbWith('item-binance-square-news:398483682207362', '真新闻标题', fullBody)
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', database: newsDb })
    await runner({
      title: '被截断的卡名',
      body: '被截断的残文…素材 id：item-binance-square-news:398483682207362',
      itemId: 'item-binance-square-news:398483682207362'
    })
    const rows = workDb.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const final = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const news = final.news as Record<string, unknown>
    expect(news.itemId).toBe('item-binance-square-news:398483682207362')
    expect(news.title).toBe('真新闻标题')
    // 群名里的对象也用真标题，不是被截断的卡名。
    expect(String(rows.at(-1)!.title_params_json)).toContain('真新闻标题')
  })
})

describe('读者要求进任务说明（原样逐字，不截断；没带就不出现）', () => {
  it('① 800 字原话逐字出现在群开场；③ 不截断', async () => {
    const { store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    const reader = `${'写给刚亏钱的人看，不超过 300 字；别提 ETF 资金流。'.repeat(26)}`
    await runner({ title: material.title, body: material.body, itemId: 'news-1', readerMessage: reader })
    const opener = businessOpeningOf(rooms.posts[0])
    expect(opener).toContain('读者自己说的话（逐字')
    expect(opener).toContain(reader)
    expect(opener).not.toContain('素材已截断')
  })

  it('② 没带要求 → 整段不出现，也没有「无要求」占位', async () => {
    const { store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    await runner({ title: material.title, body: material.body, itemId: 'news-1' })
    const opener = businessOpeningOf(rooms.posts[0])
    expect(opener).not.toContain('读者要求')
    expect(opener).not.toContain('无要求')
    expect(opener).not.toContain('暂无要求')
  })
})

describe('引用原文与读者原话分开传/分开存（2026-12-14 用户「分开传」）', () => {
  it('群开场两段分开、记录两个键分开；引用正文不出现在 reader 里、读者话不出现在引用段里', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(1)
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    const reader = '写给刚亏钱的人看；不超过 300 字；别提 ETF 资金流'
    await runner({ title: material.title, body: material.body, itemId: 'news-1', readerMessage: reader })
    const opener = rooms.posts[0] ?? ''
    const quotedAt = opener.indexOf('读者引用的原文')
    const readerAt = opener.indexOf('读者自己说的话')
    expect(quotedAt).toBeGreaterThanOrEqual(0)
    expect(readerAt).toBeGreaterThan(quotedAt)
    // 两段各是各的：引用段里没有读者的话，读者段里没有引用正文。
    const quotedSection = opener.slice(quotedAt, readerAt)
    const readerSection = opener.slice(readerAt)
    expect(quotedSection).toContain(material.body)
    expect(quotedSection).not.toContain(reader)
    expect(readerSection).toContain(reader)
    expect(readerSection).not.toContain(material.body)

    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect((payload.news as Record<string, unknown>).body).toBe(material.body)
    expect((payload.reader as Record<string, unknown>).message).toBe(reader)
  })
})

/**
 * 祖师爷不进生成群（用户 2026-12-15：「明明群就在边上」核出的边界）。
 *
 * 建群成员 = 9 棒流程角色（巳蛇 + 苍鳞 + 墨鳞；不含监工小道童）；祖师爷不在成员表里——它那边「群聊列表是空的」属正常。
 * 它能认这一单的路只有票据/记录，所以「按记录找单」必须独立于「它是否在群里」。
 */
describe('祖师爷不进生成群（查找走记录，不靠进群）', () => {
  it('任务卡成员里不含频道 bot：一行都不许把祖师爷拉进群', () => {
    const source = readFileSync(join(__dirname, 'postGenerationWorkflow.ts'), 'utf8')
    // 只有「不拉它进群」这一条成立，才谈得上「靠记录找」。写进成员表就会多一只吃上下文的。
    expect(source).not.toContain('CHANNEL_BOT_NAME')
  })
})

/**
 * 同一份记录多个写者（2026-12-15 真机）：改版在第 24 版记下频道，0.8 秒后仍在跑的生成工作流
 * 用自己内存里的 run 快照重拼整份 payload 写了第 25 版，`reviseChannel`（连 `revise`）被冲掉——
 * 第 28 版审过了却发不回读者频道（publish_revision 回「这一单没记频道」）。
 *
 * 判据：① 工作流后写的版本，必须保留别人刚写进最新一版的键；② 反过来，改版写者后写时
 * 也不能把工作流的字段（news／steps／plan）冲掉。
 */
describe('同一份记录多写者：写这一刻以最新一版为底合并', () => {
  it('改版记了频道 → 生成工作流再写一版 → publish_revision 读到的 draft 仍有 conversationKey', async () => {
    const { db, store } = seededStore()
    registerPostRecordReader({ workLog: store })
    const rooms = fakeRooms(1)
    const progressOf = rooms.client.progress
    let recorded = false
    setGroupTaskRooms({
      ...rooms.client,
      progress: async (roomId: string) => {
        if (!recorded) {
          const row = db.prepare(`select work_key from ${workLogPolicy.table} order by seq limit 1`).get() as { work_key?: string } | undefined
          if (row?.work_key !== undefined) {
            recorded = true
            // 与真机同一条路：频道回合里 revise_post 把这单的 conversationKey 记进当前版本。
            recordPostRevisionChannel(row.work_key, { conversationKey: 'conv-777' })
          }
        }
        return progressOf(roomId)
      }
    })
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    const result = await runner()
    expect(result.ok, result.detail).toBe(true)
    expect(recorded, '用例没能在工作流跑到一半时记下频道').toBe(true)

    const rows = db.prepare(`select work_key from ${workLogPolicy.table} order by seq`).all() as { work_key: string }[]
    const workKey = rows[0]!.work_key
    // 改前红：工作流后续几版把 reviseChannel 冲掉 → draft 没有 conversationKey，改版发不回去。
    expect(postRevisionDraftOf(workKey)?.conversationKey).toBe('conv-777')

    // 反方向：改版投递再写一版，工作流字段一个都不许丢。
    recordPostRevisionDelivery(workKey, 'sent')
    const latest = db.prepare(
      `select payload_json from ${workLogPolicy.table} where work_key = ? order by seq desc limit 1`
    ).get(workKey) as { payload_json: string }
    const payload = JSON.parse(latest.payload_json) as Record<string, unknown>
    expect((payload.news as Record<string, unknown>).itemId).toBe('news-1')
    expect(Array.isArray(payload.steps) ? (payload.steps as unknown[]).length : -1).toBe(8)
    expect((payload.plan as Record<string, unknown>).form).toBe('opinion-comment')
    expect((payload.revise as Record<string, unknown>).delivery).toMatchObject({ state: 'sent' })
    expect((payload.reviseChannel as Record<string, unknown>).conversationKey).toBe('conv-777')
  })
})

describe('群任务收口写 payload.tokens（按房间会话真实 usage）', () => {
  const writeSession = (home: string, sessionId: string, usages: ReadonlyArray<Record<string, unknown>>, withUsage = true): void => {
    const dir = join(home, 'sessions', 'ws', sessionId)
    mkdirSync(dir, { recursive: true })
    const events = usages.flatMap((usage, index) => [
      { type: 'turn/start', data: { turn: index + 1 } },
      withUsage
        ? { type: 'assistant/message', data: { turn: index + 1, step: 1, usage } }
        : { type: 'assistant/message', data: { turn: index + 1, step: 1, message: { role: 'assistant', content: [] }, stream: 'end' } }
    ])
    const frames = events.map((event) => zstdCompressSync(Buffer.from(`${JSON.stringify(event)}\n`)))
    writeFileSync(join(dir, 'session.v4.jsonl.zstd'), Buffer.concat(frames))
  }
  const writeRoomState = (home: string, roomId: string, sessions: Record<string, string>): void => {
    mkdirSync(join(home, 'bot'), { recursive: true })
    writeFileSync(join(home, 'bot', 'state.json'), JSON.stringify({
      rooms: { [roomId]: { id: roomId, name: '巳蛇写帖', members: Object.keys(sessions), sessions } }
    }))
  }
  const payloadsOf = (db: DatabaseSync): Array<Record<string, unknown>> =>
    (db.prepare(`select payload_json from ${workLogPolicy.table} order by seq`).all() as Array<{ payload_json: string }>)
      .map((row) => JSON.parse(String(row.payload_json)) as Record<string, unknown>)

  it('收口时按房间映射汇总各 bot 群会话 token 写入 payload.tokens；房间日志无 usage、多次更新不累加', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const home = mkdtempSync(join(tmpdir(), 'dsh-home-'))
    // 真实形态：房间会话（room-1）的 assistant/message 没有 usage；用量在参与 bot 的群会话里。
    writeSession(home, 'room-1', [{}], false)
    writeRoomState(home, 'room-1', { 'bot-a': 'session-a', 'bot-b': 'session-b' })
    writeSession(home, 'session-a', [
      { inputTokens: 100, outputTokens: 20, cacheReadTokens: 50, cacheWriteTokens: 10 }
    ])
    writeSession(home, 'session-b', [
      { inputTokens: 30, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 }
    ])
    // 干扰会话：不在房间映射里的 bot 会话不串进来。
    writeSession(home, 'session-unrelated', [
      { inputTokens: 9999, outputTokens: 999 }
    ])
    setDshProcessAccess({ start: async () => ({ state: 'ready', url: 'http://127.0.0.1:1/?token=x' }) as never, dshHome: home, fetchImpl: fetch })
    try {
      const result = await createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })()
      expect(result.ok, result.detail).toBe(true)
      const payloads = payloadsOf(db)
      const finalPayload = payloads.at(-1)!
      expect(finalPayload.tokens).toMatchObject({ input: 190, output: 25, cached: 50, calls: 2 })
      // 终态写过不止一版时每版都是整单汇总，不是逐版累加翻倍。
      const withTokens = payloads.filter((payload) => payload.tokens !== undefined)
      expect(withTokens.length).toBeGreaterThanOrEqual(1)
      expect(withTokens.every((payload) => (payload.tokens as { input: number }).input === 190)).toBe(true)
      expect(finalPayload.tokensUnavailable).toBeUndefined()
    } finally {
      setDshProcessAccess(undefined)
    }
  })

  it('读不到房间映射/参与会话都没有 usage → tokensUnavailable: true，不写假 0', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const home = mkdtempSync(join(tmpdir(), 'dsh-home-empty-'))
    setDshProcessAccess({ start: async () => ({ state: 'ready', url: 'http://127.0.0.1:1/?token=x' }) as never, dshHome: home, fetchImpl: fetch })
    try {
      const result = await createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })()
      expect(result.ok, result.detail).toBe(true)
      const finalPayload = payloadsOf(db).at(-1)!
      expect(finalPayload.tokens).toBeUndefined()
      expect(finalPayload.tokensUnavailable).toBe(true)
    } finally {
      setDshProcessAccess(undefined)
    }
  })
})


describe('§9.35 成品步保护（主理人带标记派工话 / 同棒交接话不覆盖有效成品）', () => {
  it('主理人带【正文】【标题】的派工话不覆盖墨鳞已交的正文与标题', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(
      1,
      DEFAULT_STEP_TEXTS,
      undefined,
      undefined,
      STEP_SPEAKERS,
      [
        { at: 7, speaker: SNAKE_SPEAKER, text: '【正文】已收到。@墨鳞 · 观点评论 请接着交【标题】：交 3 个候选，自己选一条，另起一行写「【标题】<最终那句>」。' },
        { at: 7, speaker: SNAKE_SPEAKER, text: '【标题】收到，这一棒交【标题】：我会先按正文拟出三个候选，核对每个候选的汉字数，再选出最终两条标题。' }
      ]
    )
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    const result = await runner()
    expect(result.ok, result.detail).toBe(true)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const steps = payload.steps as Array<Record<string, unknown>>
    expect(steps.find((step) => step.index === 6)?.actor).toBe(MOLIN_SPEAKER.name)
    expect(String(steps.find((step) => step.index === 6)?.data)).toContain('稿'.repeat(220))
    expect(String(steps.find((step) => step.index === 6)?.data)).toContain('算力新高不是利好')
    expect(String(steps.find((step) => step.index === 7)?.data)).toContain('结论：过')
    expect(payload.post).toMatchObject({ title: '算力新高不是利好，是成本线在抬' })
    expect(String((payload.post as Record<string, unknown>).body)).toContain('稿'.repeat(220))
  })

  it('同一执行者后来的交接话不覆盖已有有效正文成品', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(
      1,
      DEFAULT_STEP_TEXTS,
      undefined,
      undefined,
      STEP_SPEAKERS,
      [{ at: 7, speaker: MOLIN_SPEAKER, text: '【正文】已收到。@墨鳞 · 观点评论 请接着交【标题】：交 3 个候选，自己选一条。' }]
    )
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    const result = await runner()
    expect(result.ok, result.detail).toBe(true)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const steps = payload.steps as Array<Record<string, unknown>>
    expect(String(steps.find((step) => step.index === 6)?.data)).toContain('稿'.repeat(220))
    expect(String((payload.post as Record<string, unknown>).body)).toContain('稿'.repeat(220))
  })

  it('同一执行者新的有效正文成品可以覆盖旧成品', async () => {
    const { db, store } = seededStore()
    const rooms = fakeRooms(
      1,
      DEFAULT_STEP_TEXTS,
      { resubmit: [{ step: '正文', content: `【标题】新标题成品\n【正文】\n${'新'.repeat(220)}` }] },
      undefined,
      STEP_SPEAKERS
    )
    setGroupTaskRooms(rooms.client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    const result = await runner()
    expect(result.ok, result.detail).toBe(true)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    const steps = payload.steps as Array<Record<string, unknown>>
    expect(String(steps.find((step) => step.index === 6)?.data)).toContain('新'.repeat(220))
    expect(String((payload.post as Record<string, unknown>).body)).toContain('新'.repeat(220))
    expect((payload.post as Record<string, unknown>).title).toBe('新标题成品')
  })
})


describe('§9.34 成稿写口', () => {
  const explicitSubmitRooms = () => {
    const submitted = new Set<string>()
    let roomName = ''
    const client: HostRoomClient = {
      createRoom: async (input) => {
        roomName = input.name
        return { ok: true, value: { roomId: 'room-explicit', name: input.name } }
      },
      updateRoom: async (input) => ({ ok: true, value: { roomId: input.roomId, name: 'x', notice: input.notice ?? '' } }),
      postMessage: async () => ({ ok: true, value: null }),
      roomIdByName: async () => ({ ok: true, value: null }),
      readState: async () => ({ ok: true, value: { bots: BOTS.map((bot) => ({ ...bot })) } }),
      progress: async () => {
        const order = runningGroupTaskOrders().find((entry) => entry.workKey.startsWith('postgen:') && entry.workKey.includes(roomName))
        if (order !== undefined) {
          const index = order.stepNames.indexOf(order.currentStep)
          const token = `${order.workKey}:${order.currentStep}`
          if (index >= 0 && !submitted.has(token)) {
            submitted.add(token)
            const result = submitGroupTaskDelivery({
              workKey: order.workKey, step: order.currentStep, content: DEFAULT_STEP_TEXTS[index]!
            })
            expect(result.ok, JSON.stringify(result)).toBe(true)
          }
        }
        return { ok: true, value: [{ callId: 'c1', replies: [], speaking: [] }] }
      }
    }
    return { client }
  }

  it('§9.40 成稿即推手机：ready 写成后推一次成品；记录写 readyPush，delivery 仍 awaiting-send', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(explicitSubmitRooms().client)
    const sent: Array<Record<string, unknown>> = []
    setPostReadyWriter(() => 'ready')
    try {
      const runner = createPostGenerationRunner({
        workLog: store, dataDir: '/tmp/never-read', material, pollMs: 20,
        submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
      })
      const result = await runner()
      expect(result.ok, result.detail).toBe(true)
      expect(sent).toHaveLength(1)
      const rendered = sent[0]!.rendered as Record<string, { body: string }>
      expect(rendered['zh-CN']!.body).toContain('算力新高不是利好，是成本线在抬')
      expect(rendered['zh-CN']!.body).toContain('稿'.repeat(20))
      const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
      const last = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
      expect(last.readyPush).toMatchObject({ state: 'sent', channel: 'phone' })
      expect(last.delivery).toMatchObject({ state: 'none', channel: 'phone', reason: 'awaiting-send' })
    } finally {
      setPostReadyWriter(undefined)
    }
  })

  it('§9.40 成稿推手机失败不改成稿：记录 failed+原因，仍 succeeded/awaiting-send，不重试', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(explicitSubmitRooms().client)
    let calls = 0
    setPostReadyWriter(() => 'ready')
    try {
      const runner = createPostGenerationRunner({
        workLog: store, dataDir: '/tmp/never-read', material, pollMs: 20,
        submitNotification: async () => { calls += 1; throw new Error('channel-down') }
      })
      const result = await runner()
      expect(result.ok, result.detail).toBe(true)
      expect(calls).toBe(1)
      const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
      const last = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
      expect(rows.at(-1)!.status).toBe('succeeded')
      expect(last.readyPush).toMatchObject({ state: 'failed', channel: 'phone', reason: 'channel-down' })
      expect(last.delivery).toMatchObject({ state: 'none', reason: 'awaiting-send' })
    } finally {
      setPostReadyWriter(undefined)
    }
  })

  it('§9.40 无推送配置记 no-channel；已有 readyPush 的成稿不重复推', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(explicitSubmitRooms().client)
    setPostReadyWriter(() => 'ready')
    try {
      const noChannel = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material, pollMs: 20 })
      const first = await noChannel()
      expect(first.ok, first.detail).toBe(true)
      const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
      const last = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
      expect(last.readyPush).toMatchObject({ state: 'no-channel', channel: 'phone' })
      expect(last.delivery).toMatchObject({ state: 'none', reason: 'awaiting-send' })

      const sent: unknown[] = []
      const second = seededStore()
      setGroupTaskRooms(explicitSubmitRooms().client)
      const replay = createPostGenerationRunner({
        workLog: second.store, dataDir: '/tmp/never-read', material, pollMs: 20,
        submitNotification: async (request) => { sent.push(request) }
      })
      const result = await replay({
        title: material.title, body: material.body,
        onStart: (workKey) => {
          appendRunVersion({
            workLog: second.store,
            run: { workKey, roomId: '', roomName: '旧群', steps: [] } as never,
            revision: 1, status: 'succeeded', object: '已有成稿', newsItemId: '',
            actorKey: 'zodiac-snake', titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
            payload: {
              kind: 'post-generation', post: { title: '已有标题：谁做了什么，代价是什么', body: '旧'.repeat(220) },
              readyPush: { state: 'sent', channel: 'phone', at: '2026-12-26T00:00:00.000Z' },
              delivery: { state: 'none', channel: 'phone', at: null, reason: 'awaiting-send' }
            }
          })
        }
      })
      expect(result.ok, result.detail).toBe(true)
      expect(sent).toHaveLength(0)
      const secondRows = second.db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
      const secondLast = JSON.parse(String(secondRows.at(-1)!.payload_json)) as Record<string, unknown>
      expect(secondLast.readyPush).toMatchObject({ state: 'sent' })
    } finally {
      setPostReadyWriter(undefined)
    }
  })

  it('终审过收口：成稿写口收到 workKey/成品标题/正文；不自动发布、不推读者；终态 detail 成稿', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const writes: Array<{ workKey: string; title: string; body: string; at: number }> = []
    setPostReadyWriter((input) => { writes.push({ ...input }); return 'ready' })
    try {
      const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
      const result = await runner()
      expect(result.ok, result.detail).toBe(true)
      expect(result.detail).toContain('成稿')
      expect(publishDeliveries).toHaveLength(0)
      expect(writes).toHaveLength(1)
      expect(writes[0]!.workKey).toContain('postgen:')
      expect(writes[0]!.title).toBe('算力新高不是利好，是成本线在抬')
      expect(writes[0]!.body.length).toBeGreaterThanOrEqual(200)
      const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
      expect(rows.at(-1)!.status).toBe('succeeded')
      const last = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
      expect(String(last.detail)).toContain('成稿')
      expect(last.delivery).toMatchObject({ state: 'none', reason: 'awaiting-send' })
    } finally {
      setPostReadyWriter(undefined)
    }
  })

  it('终审「不发」：成功收口、不落成稿（写口 0 次）、不自动发布', async () => {
    const { db, store } = seededStore()
    const texts: string[] = [...DEFAULT_STEP_TEXTS]
    texts[7] = '结论：不发\n理由：不可发'
    setGroupTaskRooms(fakeRooms(1, texts).client)
    const writes: unknown[] = []
    setPostReadyWriter((input) => { writes.push(input); return 'ready' })
    try {
      const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
      const result = await runner()
      expect(result.ok, result.detail).toBe(true)
      expect(writes).toHaveLength(0)
      expect(publishDeliveries).toHaveLength(0)
      const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
      expect(rows.at(-1)!.status).toBe('succeeded')
    } finally {
      setPostReadyWriter(undefined)
    }
  })

  it('成稿终态写回带 postAuthority ready：已有旧有效成品时仍写成本单成品（§9.35 衔接）', async () => {
    const { db, store } = seededStore()
    setGroupTaskRooms(fakeRooms(1).client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    const result = await runner({
      title: material.title, body: material.body,
      onStart: (workKey) => {
        appendRunVersion({
          workLog: store,
          run: { workKey, roomId: '', roomName: '旧群', steps: [] } as never,
          revision: 1, status: 'succeeded', object: '旧成品', newsItemId: '',
          actorKey: 'zodiac-snake', titleKey: 'pages.intelligence.portal.dashboard.workLog.title.snake.aiAction',
          payload: { kind: 'post-generation', post: { title: '旧成品标题：旧的一篇，代价是什么', body: '旧'.repeat(220) } }
        })
      }
    })
    expect(result.ok, result.detail).toBe(true)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const last = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect((last.post as Record<string, unknown>).title).toBe('算力新高不是利好，是成本线在抬')
    expect(String((last.post as Record<string, unknown>).body)).toContain('稿'.repeat(10))
  })
})

describe('§9.36.2 原文/素材包写入 payload.sourcePack', () => {
  it('素材单经 submit_delivery 交 sourcePack：记录带完整原文包；其它棒没有；旧单没有该键（回退旧路径）', async () => {
    const { db, store } = seededStore()
    const base = Date.parse('2026-12-13T02:00:00.000Z')
    let submitted = false
    const client: HostRoomClient = {
      createRoom: async (input) => ({ ok: true, value: { roomId: 'room-pack', name: input.name } }),
      updateRoom: async (input) => ({ ok: true, value: { roomId: input.roomId, name: 'x', notice: input.notice ?? '' } }),
      postMessage: async () => ({ ok: true, value: null }),
      roomIdByName: async () => ({ ok: true, value: null }),
      readState: async () => ({ ok: true, value: { bots: BOTS.map((bot) => ({ ...bot })) } }),
      progress: async () => {
        const order = runningGroupTaskOrders().filter((entry) => entry.workKey.startsWith('postgen:')).at(-1)
        if (order === undefined) return { ok: true as const, value: [] }
        const stepIndex = order.stepNames.indexOf(order.currentStep)
        if (stepIndex === 1) {
          if (submitted) return { ok: true as const, value: [] }
          submitted = true
          const full = '原文全文'.repeat(5_000)
          const result = submitGroupTaskDelivery({
            workKey: order.workKey,
            step: '素材单',
            content: DEFAULT_STEP_TEXTS[1],
            at: base + 1_500,
            fields: {
              materialSheet: {
                事实句: '算力创高', 原文引句: '「算力 1,050 EH/s」', 读数明细: '成本 48,000 美元',
                来源与链接: 'https://example.com/news-1', 发布时间: '2026-12-13T01:00:00Z',
                传导: '算力→成本→价格', 失效条件: '算力跌破 800 EH/s'
              },
              sourcePack: {
                version: 1,
                items: [
                  { ref: 'news:news-1', kind: 'article', status: 'ok', fetchedAt: '2026-12-13T02:00:00Z', content: full },
                  { ref: 'reading:eth-funding', kind: 'reading', status: 'failed', reason: 'timeout', fetchedAt: '2026-12-13T02:00:00Z' }
                ]
              }
            }
          })
          expect(result.ok).toBe(true)
          return { ok: true as const, value: [] }
        }
        if (stepIndex >= 0 && stepIndex < DEFAULT_STEP_TEXTS.length) {
          submitGroupTaskDelivery({
            workKey: order.workKey, step: order.currentStep,
            content: DEFAULT_STEP_TEXTS[stepIndex]!, at: base + stepIndex * 1_000
          })
        }
        return { ok: true as const, value: [] }
      }
    }
    setGroupTaskRooms(client)
    const runner = createPostGenerationRunner({ workLog: store, dataDir: '/tmp/never-read', material })
    const result = await runner()
    expect(result.ok, result.detail).toBe(true)
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const payload = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect(payload.sourcePack).toMatchObject({
      version: 1,
      items: [
        expect.objectContaining({ ref: 'news:news-1', status: 'ok', content: '原文全文'.repeat(5_000) }),
        expect.objectContaining({ ref: 'reading:eth-funding', status: 'failed', reason: 'timeout' })
      ]
    })
    const steps = payload.steps as Array<Record<string, unknown>>
    expect((steps[1]!.fields as Record<string, unknown>).sourcePack).toMatchObject({ version: 1 })
    expect((steps[2]!.fields as Record<string, unknown> | undefined)?.sourcePack).toBeUndefined()
    // 旧单（没有 sourcePack）不补键、不迁移、不报错。
    const old = fakeRooms(1)
    setGroupTaskRooms(old.client)
    const oldDb = seededStore()
    const oldRunner = createPostGenerationRunner({ workLog: oldDb.store, dataDir: '/tmp/never-read', material })
    const oldResult = await oldRunner()
    expect(oldResult.ok, oldResult.detail).toBe(true)
    const oldRows = oldDb.db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    const oldPayload = JSON.parse(String(oldRows.at(-1)!.payload_json)) as Record<string, unknown>
    expect('sourcePack' in oldPayload).toBe(false)
  })
})

describe('§102 显式成品绑定在跑单', () => {
  it('reportGroupTaskFinished 带 post 的真实单：成品进入工作记录并落成稿（不依赖 9 棒 steps 已齐）', async () => {
    const { db, store } = seededStore()
    const title = '显式成品标题：谁做了什么，代价是什么'
    const body = '明'.repeat(220)
    let reported = false
    const client: HostRoomClient = {
      createRoom: async (input) => ({ ok: true, value: { roomId: 'room-explicit-post', name: input.name } }),
      updateRoom: async (input) => ({ ok: true, value: { roomId: input.roomId, name: 'x', notice: input.notice ?? '' } }),
      postMessage: async () => ({ ok: true, value: null }),
      roomIdByName: async () => ({ ok: true, value: null }),
      readState: async () => ({ ok: true, value: { bots: BOTS.map((bot) => ({ ...bot })) } }),
      progress: async () => {
        const order = runningGroupTaskOrders().filter((entry) => entry.workKey.startsWith('postgen:')).at(-1)
        if (order !== undefined && !reported) {
          reported = true
          reportGroupTaskFinished(order.workKey, {
            status: 'succeeded', detail: '手交成品收口', post: { title, body }
          })
        }
        return { ok: true, value: [] }
      }
    }
    setGroupTaskRooms(client)
    const writes: Array<{ workKey: string; title: string; body: string; at: number }> = []
    const sent: Array<Record<string, unknown>> = []
    setPostReadyWriter((input) => { writes.push({ ...input }); return 'ready' })
    try {
      const runner = createPostGenerationRunner({
        workLog: store, dataDir: '/tmp/never-read', material, pollMs: 20,
        submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
      })
      const result = await runner()
      expect(result.ok, result.detail).toBe(true)
      expect(result.detail).toContain('成稿')
      expect(writes).toHaveLength(1)
      expect(writes[0]).toMatchObject({ title, body })
      expect(sent).toHaveLength(1)
      const rendered = sent[0]!.rendered as Record<string, { body: string }>
      expect(rendered['zh-CN']!.body).toContain(title)
      expect(rendered['zh-CN']!.body).toContain(body)
      const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
      expect(rows.at(-1)!.status).toBe('succeeded')
      const last = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
      expect(last.post).toMatchObject({ title, body })
      expect(last.delivery).toMatchObject({ state: 'none', reason: 'awaiting-send' })
    } finally {
      setPostReadyWriter(undefined)
    }
  })
})

describe('§9.42.4 自动失败具名原因贯通与失败四件', () => {
  it('平台自动 failed 具名原因：不走缺稿阶梯，push/群说明/返回 detail 与 payload.fail 四处一致', async () => {
    const { db, store } = seededStore()
    const posted: string[] = []
    let rejected = false
    const client: HostRoomClient = {
      createRoom: async (input) => ({ ok: true, value: { roomId: 'room-fail-named', name: input.name } }),
      updateRoom: async (input) => ({ ok: true, value: { roomId: input.roomId, name: 'x', notice: input.notice ?? '' } }),
      postMessage: async ({ text }) => { posted.push(text); return { ok: true, value: null } },
      roomIdByName: async () => ({ ok: true, value: null }),
      readState: async () => ({ ok: true, value: { bots: BOTS.map((bot) => ({ ...bot })) } }),
      progress: async () => {
        const order = runningGroupTaskOrders().filter((entry) => entry.workKey.startsWith('postgen:')).at(-1)
        if (order !== undefined) {
          const index = order.stepNames.indexOf(order.currentStep)
          if (index >= 0 && index < 3) {
            submitGroupTaskDelivery({ workKey: order.workKey, step: order.currentStep, content: DEFAULT_STEP_TEXTS[index]! })
          } else if (order.currentStep === '选观点' && !rejected) {
            rejected = true
            for (let i = 0; i < 3; i += 1) {
              submitGroupTaskDelivery({ workKey: order.workKey, step: '选观点', content: '' })
            }
          }
        }
        return { ok: true as const, value: [] }
      }
    }
    setGroupTaskRooms(client)
    const sent: Array<Record<string, unknown>> = []
    const runner = createPostGenerationRunner({
      workLog: store, dataDir: '/tmp/never-read', material, pollMs: 20,
      submitNotification: async (request) => { sent.push(request as unknown as Record<string, unknown>) }
    })
    const result = await runner()
    const expected = '卡在选观点：交付原文是空的（连续 3 次被拒）'
    expect(result.ok).toBe(false)
    expect(result.detail).toBe(expected)
    expect(result.detail).not.toContain('逻辑大纲还没交')
    const rows = db.prepare(`select * from ${workLogPolicy.table} order by seq`).all() as Record<string, unknown>[]
    expect(rows.at(-1)!.status).toBe('failed')
    const last = JSON.parse(String(rows.at(-1)!.payload_json)) as Record<string, unknown>
    expect(last.detail).toBe(expected)
    expect(last.fail).toMatchObject({
      code: 'rejected',
      group: expect.stringContaining('巳蛇 · 生成帖子 · '),
      step: '选观点',
      last: expected
    })
    expect(sent).toHaveLength(1)
    const body = String(((sent[0]!.rendered as Record<string, Record<string, unknown>>)['zh-CN']).body)
    expect(body).toBe(expected)
    expect(posted).toContain(`本单失败：${expected}`)
  })
})

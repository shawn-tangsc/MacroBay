import { DatabaseSync } from 'node:sqlite'

import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { agentRoles, writerRoles } from '../../../contracts/agentRoles'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { POST_GROUP_CREATE_TIMEOUT_MS, POST_QUESTION_TIMEOUT_MS } from './postWorkflowTimeouts'
import { LONG_QUESTION_STEPS } from './postWorkflow'
import { OUTLINE_TIMEOUT_MS } from './postParallelBaton'
import { postTimeoutSentence } from './postWorkflowRecord'
import { createWorkLogStore } from '../store/workLogStore'
import {
  GATE_STYLE_QUESTION, createPostWorkflow, draftFetchQuestion, parseFetchedDraft, parseGateAndStyle, parseGroupState
} from './postWorkflow'
import { draftPollQuestion, parseNudgeReply, publishPollQuestion } from './postWorkflowPrompts'
import { acceptNudgeTarget, shouldNudge } from './postWorkflowFetch'
import { GROUP_CREATE_TIMEOUT_MS } from './groupCreate'
import {
  GROUP_NOTICE, buildGroupKickoffRequestGoal, buildGroupName, groupMemberNames, parseGroupReply, shortOrderId
} from './publishGroupRequest'

/**
 * 2026-12-11 结构改（用户「一步到位」）：工作流不再自己问五问。
 * 现在的形状是：**初判 → 建群＋公告＋开场 → 等群里交定稿（一次长调用）→ 投递 → 解散**。
 * 群里那四问（候选／选观点／写手六段／审稿核数）不再由工作流问。
 */
function seeded() {
  const database = new DatabaseSync(':memory:')
  return { database, workLog: createWorkLogStore(database) }
}

function seededBoard() {
  const database = new DatabaseSync(':memory:')
  return { database, board: createPublishBoardStore(database, () => 1_000) }
}

const title = '量子偷币 21 秒，机器一台都没有'
const paragraph = '谷歌那份论文估计 21 秒能找回私钥，机器今天不存在。抗量子已经是机构入场券，拿 SOL 的人该先护住长期仓位。'
const postText = `${title}\n\n${paragraph}`
const groupName = buildGroupName({ materialTitle: title, now: 1_000 })
const postReply = '<稿>\n' + postText + '\n</稿>\nSTATE: 白鳞=done|巳蛇=done|墨鳞=done'

type OtherReply = { ok: true; text: string; status: 'ok' | 'empty' } | { ok: false; code: string }

const isFinalAsk = (goal: string): boolean => goal.includes('最终定稿原样回给我')
/** 轮询那一问（2026-12-12：小道童不会等，稿靠每 60 秒问一次取）。 */
const isPoll = (goal: string): boolean => goal.includes('这一单写完了吗')

function defaultOther(goal: string): OtherReply {
  if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
  if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
  if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
  if (isPoll(goal) || isFinalAsk(goal)) return { ok: true, text: postReply, status: 'ok' }
  if (goal.includes('请解散群聊')) return { ok: true, text: `DISSOLVE:${groupName}`, status: 'ok' }
  return { ok: false, code: 'timeout' }
}

function context(
  answers: readonly string[],
  overrides: Record<string, unknown> = {},
  other: (goal: string) => OtherReply = defaultOther
) {
  const asked: string[] = []
  const askedOther: Array<{ botName: string; goal: string }> = []
  const delivered: Array<{ text: string; part?: string; source?: { sourceType: string; sourceId: string } }> = []
  const reported: Array<{ code: string; detail?: string }> = []
  const logged: Array<{ event: string; fields: Record<string, unknown> }> = []
  let index = 0
  return {
    asked, askedOther, delivered, reported, logged,
    ctx: {
      requestKey: 'liuyao-post-1',
      botName: '巳蛇 · 审稿发帖',
      goal: '这条对持币的人意味着什么',
      materialTitle: title,
      caller: { botId: 'session-1', sessionId: 'session-1', dispatchId: 'dispatch-1' },
      ask: async (text: string) => { asked.push(text); const answer = answers[Math.min(index, answers.length - 1)]; index += 1; return answer },
      askOther: async (goal: { botName: string; goal: string }) => { askedOther.push(goal); return other(goal.goal) },
      log: (event: string, fields: Record<string, unknown>) => { logged.push({ event, fields }) },
      deliver: async (text: string, part?: string, source?: { sourceType: string; sourceId: string }) => { delivered.push({ text, part, source }); return { ok: true as const } },
      reportFailure: async (reason: { code: string; detail?: string }) => { reported.push(reason); return { ok: true as const } },
      ...overrides
    }
  }
}

const isGroupOp = (goal: string): boolean =>
  goal.includes('请建一个群聊') || goal.includes('群公告设为') ||
  goal.includes('发一条开场') || goal.includes('请解散群聊') || goal.includes('这一单写完了吗') ||
  goal.includes('PARALLEL:ok')

const contentCalls = (asked: readonly string[], askedOther: readonly { goal: string }[]): number =>
  asked.length + askedOther.filter((entry) => !isGroupOp(entry.goal)).length

describe('群内成稿（初判 → 建群开场 → 等定稿 → 投递 → 解散）', () => {
  it('正常一单：初判 1 次＋建群／公告／开场 3 次＋轮询取稿 1 次、整篇原样投、记录齐、不解散群', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
    const { ctx, asked, askedOther, delivered, reported, logged } = context(['能：快讯'])
    // 中途快照：开场那一刻，殿上该已经有一行 running（不是干完才出现）。
    const midStatus: string[] = []
    const ctxAskOther = ctx.askOther
    ctx.askOther = async (goal: { botName: string; goal: string }) => {
      if (goal.goal.includes('发一条开场')) {
        const mid = database.prepare("select status from mi_work_log where work_key='askbot:liuyao-post-1' order by seq desc limit 1").get() as { status?: string } | undefined
        midStatus.push(mid?.status ?? 'none')
      }
      return ctxAskOther(goal)
    }
    await workflow(ctx as never)

    // 工作流只问一次初判；等定稿是一次长调用 → 内容调用共 2 次。
    // 初判 1 ＋ 取稿后问一次大纲（2026-12-12：大纲由巳蛇自己写，工作流只取回原文）。
    expect(asked).toHaveLength(2)
    expect(asked[1]).toContain('大纲：')
    expect(asked[0]).toContain(GATE_STYLE_QUESTION)
    expect(asked[0]).toContain('有没有一个让人想点开的点')
    // 内容调用＝初判＋大纲 2 次；对小道童：建群／公告／开场 3 次 ＋ 轮询取稿（稿一次问到就停）。
    expect(asked).toHaveLength(2)
    expect(contentCalls(asked, askedOther)).toBe(2)
    // 开场只负责发（真机：它不会等，发完就回一句「好的」）；稿靠轮询。
    const kickoffGoal = askedOther.find((entry) => entry.goal.includes('发一条开场'))!.goal
    expect(kickoffGoal).toContain('KICKOFF:ok')
    expect(kickoffGoal).toContain('不要在群里等稿')
    const polls = askedOther.filter((entry) => isPoll(entry.goal))
    expect(polls).toHaveLength(1)
    expect(polls[0]!.goal).toContain('WAIT')
    expect(polls[0]!.goal).toContain(groupName)
    const pollLog = logged.filter((item) => item.fields.step === 'draft-poll')
    expect(pollLog).toHaveLength(1)
    expect(pollLog[0]!.fields.outcome).toBe('draft')
    expect(pollLog[0]!.fields.attempt).toBe(1)

    // 群里四问不再由工作流问：没有任何写手提示词、没有候选问题。
    for (const entry of askedOther) expect(entry.goal).not.toContain('[[标题]]')
    // 一个群名只算一次：建群那条带群名；解散现在默认不发（AUTO_DISSOLVE=false）。
    const createGoal = askedOther.find((entry) => entry.goal.includes('请建一个群聊'))!.goal
    expect(createGoal).toContain(groupName)
    expect(askedOther.some((entry) => entry.goal.includes('请解散群聊'))).toBe(false)
    expect(reported).toHaveLength(0)
    expect(delivered).toHaveLength(1)
    expect(delivered[0]!.text).toBe(postText)

    const post = boardDb.prepare('select group_name, group_fallback from publish_post').get() as Record<string, unknown>
    expect(post.group_name).toBe(groupName)
    expect(post.group_fallback).toBe(0)
    const version = boardDb.prepare('select title, body_text, writer, writer_fallback from publish_post_version').get() as Record<string, unknown>
    expect(version.title).toBe(title)
    expect(version.body_text).toBe(postText)
    expect(version.writer).toBeNull()
    expect(version.writer_fallback).toBe(0)

    const costLog = logged.find((item) => item.event === 'ask-bot-post-cost')
    expect(costLog, '成本日志').toBeDefined()
    // 初判 1 ＋ 开场 1 ＋ 并行派前置 1 ＋ 大纲 1（2026-12-12）。
    expect(costLog!.fields.calls).toBe(4)
    expect(costLog!.fields.estimated).toBe(true)
    const fetchLog = logged.find((item) => item.fields.step === 'draft-fetch')
    expect(fetchLog!.fields.stateMembers).toBe(3)
    const positions = JSON.parse(String((boardDb.prepare('select segment_positions_json from publish_post_version').get() as Record<string, unknown>).segment_positions_json)) as { groupState: Array<{ name: string; status: string }> }
    // 大纲三键：键要在（缺项写 null，不替它编）——抽屉那三行靠它。
    for (const key of ['chainSteps', 'beats', 'segments', 'material', 'question', 'audience', 'conduction', 'readings', 'moneyAnswer', 'layout', 'candidates', 'brief']) expect(Object.keys(positions)).toContain(key)
    expect(positions.groupState).toEqual([
      { name: '白鳞', status: 'done' }, { name: '巳蛇', status: 'done' }, { name: '墨鳞', status: 'done' }
    ])

    const steps = new Set(logged.map((item) => item.fields.step))
    // 解散那一步现在默认不发生（AUTO_DISSOLVE=false），所以不再断言 group-dissolve。
    for (const step of ['group-create', 'group-notice', 'group-kickoff', '初判+版面', 'draft-fetch']) {
      expect(steps.has(step), step).toBe(true)
    }

    // 三版：① 已收到 · 判断中 ② 正在写稿 · 群名 ③ 终态；殿上按 workKey 折叠仍一行。
    const revisions = database.prepare("select revision, status, payload_json from mi_work_log where work_key='askbot:liuyao-post-1' order by revision").all() as Array<Record<string, unknown>>
    expect(revisions.map((row) => row.revision)).toEqual([1, 2, 3])
    expect((JSON.parse(String(revisions[0]!.payload_json)) as { summary: string }).summary).toBe('已收到 · 判断中')
    expect((JSON.parse(String(revisions[1]!.payload_json)) as { summary: string }).summary).toMatch(/^已收到 \d{2}:\d{2} · 正在写稿 · /)
    expect((JSON.parse(String(revisions[2]!.payload_json)) as { summary: string }).summary).toContain('已收到 08:00 → ')
    expect(revisions[2]!.status).toBe('succeeded')
    // 开跑就有一行 running；跑完同一条 workKey 换终态——殿上仍只有一行。
    expect(midStatus[0]).toBe('running')
    const folded = workLog.list().items.filter((item) => item.workKey === 'askbot:liuyao-post-1')
    expect(folded).toHaveLength(1)
    expect(folded[0]!.status).toBe('succeeded')

    const workRow = database.prepare('select title_params_json, payload_json from mi_work_log order by seq desc limit 1').get() as Record<string, unknown>
    expect((JSON.parse(String(workRow.title_params_json)) as { object: string }).object).toBe(`关于〈${title}〉的帖子`)
    const workPayload = JSON.parse(String(workRow.payload_json)) as { summary: string; deliverable: string }
    // 工作流没有回执可拆：第一行明确降级并留原因，不编一句观点。
    // 第二行是两条轴：流程（成稿成功）＋ 推送（已送达）＋殿（已记），时刻按本机时区。
    expect(workPayload.summary.split('\n')[0]).toBe('观点未交')
    expect(workPayload.summary).toContain('成稿成功 · 手机已送达')
    expect(workPayload.summary).toContain('殿已记')
    expect(workPayload.deliverable).toBe(postText)
  })

  it('群里回「没有稿」：按空处理、零投递、记 incomplete、现在不解散群', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
    const { ctx, delivered, reported, askedOther } = context(['能：快讯'], {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
      if (goal.includes('群公告设为') || goal.includes('发一条开场')) return { ok: true, text: 'OK', status: 'ok' }
      if (isFinalAsk(goal)) return { ok: true, text: '没有稿', status: 'ok' }
      if (goal.includes('请解散群聊')) return { ok: true, text: 'DISSOLVE:x', status: 'ok' }
      return { ok: false, code: 'timeout' }
    })
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported.map((entry) => entry.code)).toContain('incomplete')
    // 用户 2026-12-11：暂时不解散群（AUTO_DISSOLVE=false）——群留着，人能进去看稿。
    expect(askedOther.some((entry) => entry.goal.includes('请解散群聊'))).toBe(false)
  })

  it('以账为准①：账本有投递记录、群里没回执 → 结论写「已发出」，且必须回读者一句，不许静默成功', async () => {
    const { database, workLog } = seeded()
    const { board } = seededBoard()
    board.createPost({ id: 'liuyao-post-1', originKind: 'reader', now: 1_000, state: 'published' })
    board.appendVersion({ postId: 'liuyao-post-1', version: 1, title, bodyJson: '{}', bodyText: postText, contentHash: 'h', origin: 'writer', editor: 'writer' })
    board.appendAttempt({ postId: 'liuyao-post-1', version: 1, attemptedAt: 1_000, channelId: 'c1', result: 'sent', attemptNo: 1 })
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
    const { ctx, delivered, reported } = context(['能：快讯'], {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
      if (goal.includes('群公告设为') || goal.includes('发一条开场')) return { ok: true, text: 'OK', status: 'ok' }
      if (goal.includes('写完了吗') || goal.includes('最终定稿原样回给我') || goal.includes('发出去了吗')) return { ok: true, text: '没有稿', status: 'ok' }
      return { ok: false, code: 'timeout' }
    })
    await workflow(ctx as never)
    expect(reported).toHaveLength(0)
    // 2026-12-13 真机：账本说「之前发过」不等于「这次办成了」。读者刚为重发/换素材发过话，
    // 派活那一刻只听过一句「已受理」；这里必须再给一句能判读的话，否则读者以为它死了。
    expect(delivered).toHaveLength(1)
    expect(delivered[0]!.part).toBe('failure')
    expect(delivered[0]!.text).toContain('已经发出过')
    expect(delivered[0]!.text).toContain('重发')
    const row = database.prepare("select status, payload_json from mi_work_log where work_key='askbot:liuyao-post-1' order by seq desc limit 1").get() as { status?: string; payload_json?: string }
    expect(row?.status).toBe('succeeded')
    expect(String(row?.payload_json)).toContain('账本已记')
    expect(String(row?.payload_json)).toContain('这次没有再发')
  })

  it('以账为准②：账本只有稿没投递 → 结论写「稿在群里，没发出去」', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    board.createPost({ id: 'liuyao-post-1', originKind: 'reader', now: 1_000, state: 'ready' })
    board.appendVersion({ postId: 'liuyao-post-1', version: 1, title, bodyJson: '{}', bodyText: postText, contentHash: 'h', origin: 'writer', editor: 'writer' })
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
    const { ctx, reported } = context(['能：快讯'], {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
      if (goal.includes('群公告设为') || goal.includes('发一条开场')) return { ok: true, text: 'OK', status: 'ok' }
      if (goal.includes('写完了吗') || goal.includes('最终定稿原样回给我') || goal.includes('发出去了吗')) return { ok: true, text: '没有稿', status: 'ok' }
      return { ok: false, code: 'timeout' }
    })
    await workflow(ctx as never)
    expect(reported.map((entry) => entry.detail ?? '').join('\n')).toContain('稿在群里，没发出去')
  })

  it('公告没设上：失败通知里必须写「群公告没设上」，不许静默（真机：2594 字被拒还回 ok）', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
    const { ctx, reported, askedOther } = context(['能：快讯'], {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}｜NOTICE:fail:公告超长`, status: 'ok' }
      if (goal.includes('设为群公告')) return { ok: true, text: 'NOTICE:fail:公告超长', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('这一单写完了吗') || goal.includes('最终定稿原样回给我')) return { ok: true, text: '没有稿', status: 'ok' }
      if (goal.includes('请解散群聊')) return { ok: true, text: 'DISSOLVE:x', status: 'ok' }
      return { ok: false, code: 'timeout' }
    })
    await workflow(ctx as never)
    expect(reported.length).toBeGreaterThan(0)
    expect(reported[0]?.detail ?? '').toContain('群公告没设上')
    // 群里也留一句：不许整组人在一份空公告上按记忆跑。
    // 2026-12-12 用户定：公告由建群的人顺手设，工作流不再单独发一步，也不再往群里喊「公告没设上」。
    expect(askedOther.some((entry) => entry.goal.includes('群公告设为'))).toBe(false)
  })

  it('公告读不回来（setup-only）：按已设上处理，不报警、不写失败、群里不说「公告没设上」', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
      const { ctx, reported, askedOther, delivered } = context(['能：快讯'], {}, (goal) => {
        if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
        // 2026-12-12 真机：回读用 read_group_chat 读不到公告 → 回了 setup-only。公告其实设上了。
        if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}｜NOTICE:setup-only`, status: 'ok' }
        return defaultOther(goal)
      })
      const text = `标题\n${postText}`
      const reply = { ok: true as const, text: `<稿>\n${text}\n</稿>`, status: 'ok' as const }
      ctx.askOther = async (goal: { botName: string; goal: string }) => {
        askedOther.push(goal)
        if (goal.goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}｜NOTICE:setup-only`, status: 'ok' }
        return goal.goal.includes('这一单写完了吗') || goal.goal.includes('最终定稿原样回给我') ? reply : defaultOther(goal.goal)
      }
      await workflow(ctx as never)
      expect(reported).toHaveLength(0)
      expect(delivered[0]!.text).toBe(text)
      expect(askedOther.some((entry) => entry.goal.includes('【公告没设上】'))).toBe(false)
      expect(warns.join('\n')).toContain('askbot-group-notice-unverified')
      expect(warns.join('\n')).not.toContain('askbot-group-notice-failed')
    } finally {
      console.warn = original
    }
  })

  it('投递失败＝半成：帖子那栏仍「成稿成功」，手机那栏写未送达，不判 failed', async () => {
    const { database, workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
    const { ctx, reported } = context(['能：快讯'], { deliver: async () => ({ ok: false as const, code: 'channel-disabled' }) })
    await workflow(ctx as never)
    const row = database.prepare('select status, payload_json from mi_work_log order by seq desc limit 1').get() as Record<string, unknown>
    // 帖子本身是成的（succeeded 不是 failed），手机那栏单独记未送达。
    expect(row.status).toBe('succeeded')
    const payload = JSON.parse(String(row.payload_json)) as { summary: string; deliveryStatus?: string }
    // 通道被关＝**无可用频道**（不是发送失败）：这是配置状态，文案照实写。
    expect(payload.summary).toContain('成稿成功')
    expect(payload.summary).toContain('无可用频道')
    expect(payload.deliveryStatus).toBe('no-channel')
    expect(reported.map((entry) => entry.code)).toContain('deliver-failed')
    expect(database.prepare('select count(distinct work_key) as n from mi_work_log').get()).toMatchObject({ n: 1 })
  })

  it('有通道但发送失败＝半成：手机未送达（原因），帖子那栏仍是成稿成功', async () => {
    const { database, workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
    const { ctx } = context(['能：快讯'], { deliver: async () => ({ ok: false as const, code: 'send-failed' }) })
    await workflow(ctx as never)
    const row = database.prepare('select status, payload_json from mi_work_log order by seq desc limit 1').get() as Record<string, unknown>
    expect(row.status).toBe('succeeded')
    const payload = JSON.parse(String(row.payload_json)) as { summary: string; deliveryStatus?: string }
    expect(payload.summary).toContain('手机未送达（send-failed）')
    expect(payload.deliveryStatus).toBe('failed')
  })

  it('开场挂住：单问闸到点判 timeout，零投递、不解散群', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, questionTimeoutMs: 20 })
    const { ctx, delivered, reported, askedOther } = context(['能：快讯'], {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return new Promise<never>(() => {}) as never
      if (goal.includes('请解散群聊')) return { ok: true, text: 'DISSOLVE:x', status: 'ok' }
      return { ok: false, code: 'timeout' }
    })
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported.map((entry) => entry.code)).toContain('timeout')
    expect(askedOther.some((entry) => entry.goal.includes('请解散群聊'))).toBe(false)
  })

  it('初判说「不能」：驳回、零投递、不建群、不等定稿', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, now: () => 1_000 })
    const { ctx, delivered, reported, askedOther } = context(['不能：没有经济价值'])
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported).toEqual([{ code: 'draft-rejected', detail: '不能：没有经济价值' }])
    expect(askedOther).toHaveLength(0)
    const row = database.prepare('select status, payload_json from mi_work_log order by seq desc limit 1').get() as Record<string, unknown>
    expect(row.status).toBe('refused')
    expect(JSON.parse(String(row.payload_json)).summary).toBe('已收到 08:00 → 未交回 · 不能：没有经济价值 · 用时 0 秒')
  })

  it('初判只回「能」没版面词：按快讯走并记 styleDefaulted', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
    const { ctx } = context(['能'])
    await workflow(ctx as never)
    const positions = JSON.parse(String((boardDb.prepare('select segment_positions_json from publish_post_version').get() as Record<string, unknown>).segment_positions_json)) as { style: string; styleDefaulted: boolean }
    expect(positions.style).toBe('qinglin')
    expect(positions.styleDefaulted).toBe(true)
  })

  it('建群失败：没有群就没有车间——零投递、记 incomplete', async () => {
    const { database, workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
    const { ctx, delivered, reported } = context(['能：快讯'], {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: '好的，我建了一个群', status: 'ok' }
      return defaultOther(goal)
    })
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported.map((entry) => entry.code)).toContain('incomplete')
    const row = database.prepare('select payload_json from mi_work_log order by seq desc limit 1').get() as Record<string, unknown>
    const summary = (JSON.parse(String(row.payload_json)) as { summary: string }).summary
    expect(summary).toContain('没发出去：群没建起来')
    expect(summary).toContain('不用你做什么')
  })

  it('公告失败：开场照发、稿照投，只记 warn', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
      const { ctx, delivered, reported } = context(['能：快讯'], {}, (goal) => {
        if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
        if (goal.includes('群公告设为')) return { ok: false, code: 'timeout' }
        return defaultOther(goal)
      })
      await workflow(ctx as never)
      expect(reported).toHaveLength(0)
      expect(delivered[0]!.text).toBe(postText)
      expect(warns.join('\n')).toContain('askbot-group-notice-unverified')
    } finally {
      console.warn = original
    }
  })

  it('开场失败（没拿到稿）：零投递、记 timeout、现在不解散群', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
    const { ctx, delivered, reported, askedOther } = context(['能：快讯'], {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: false, code: 'failed' }
      if (goal.includes('请解散群聊')) return { ok: true, text: 'DISSOLVE:x', status: 'ok' }
      return { ok: false, code: 'timeout' }
    })
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported.map((entry) => entry.code)).toContain('timeout')
    expect(askedOther.some((entry) => entry.goal.includes('请解散群聊'))).toBe(false)
  })

  it('自动解散已关闭：成功也不发 DISSOLVE（代码保留，开关默认关）', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
    const { ctx, delivered, askedOther } = context(['能：快讯'])
    await workflow(ctx as never)
    expect(delivered).toHaveLength(1)
    expect(askedOther.filter((entry) => entry.goal.includes('请解散群聊'))).toHaveLength(0)
  })

  it('「已收到」那行写不进去：只 warn，流程照走、稿照发', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    let calls = 0
    const flaky = {
      ...workLog,
      appendWorkLog: (entry: Parameters<typeof workLog.appendWorkLog>[0]) => {
        calls += 1
        if (calls === 1) throw new Error('disk full')
        return workLog.appendWorkLog(entry)
      }
    }
    const workflow = createPostWorkflow({ workLog: flaky, board, now: () => 1_000, quotaWaitMs: 1, pollIntervalMs: 1 })
    const { ctx, delivered } = context(['能：快讯'])
    await workflow(ctx as never)
    expect(delivered[0]!.text).toBe(postText)
  })

  it('重放：不重复建群、不新增行', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const first = context(['能：快讯'])
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000 })(first.ctx as never)
    const second = context(['能：快讯'])
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 2_000 })(second.ctx as never)
    // 一条运行链两版（running → 终态），不原地 UPDATE；重放不新增第三版。
    // 一条运行链三版（已收到 → 正在写稿 → 终态），不原地 UPDATE；重放不新增第四版。
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 3 })
    for (const table of ['publish_post', 'publish_post_version', 'publish_delivery_attempt']) {
      expect(boardDb.prepare(`select count(*) as c from ${table}`).get(), table).toEqual({ c: 1 })
    }
  })

  it('缺素材标题：不塞假对象（titleParams 空），原因进 payload', async () => {
    const { database, workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
    const { ctx } = context(['能：快讯'], { materialTitle: undefined })
    await workflow(ctx as never)
    const row = database.prepare('select title_params_json, payload_json from mi_work_log').get() as Record<string, unknown>
    // 没有对象就不写 titleParams（殿上按「对象未提供」退化），原因码在 payload 里。
    expect(row.title_params_json).toBe('{}')
    expect(JSON.parse(String(row.payload_json)).objectFallback).toBe('material-title-missing')
  })

  it('角色表缺一个写手：照常建群（成员少一个）、记 warn、帖照发', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const roles = [...agentRoles, ...writerRoles].filter((role) => role.agentId !== 'publish-writer-bailin')
      const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, roles })
      const { ctx, askedOther, delivered } = context(['能：快讯'])
      await workflow(ctx as never)
      expect(delivered[0]!.text).toBe(postText)
      expect(askedOther[0]!.goal).not.toContain('白鳞 · 选题')
      expect(warns.join('\n')).toContain('askbot-group-member-unmapped')
    } finally {
      console.warn = original
    }
  })
})

describe('初判与定稿的形状判据', () => {
  it('初判：以「能」开头才算过；版面词取不到按快讯并标默认', () => {
    expect(parseGateAndStyle('能：深度')).toEqual({ allowed: true, style: 'molin', styleDefaulted: false })
    expect(parseGateAndStyle('能')).toEqual({ allowed: true, style: 'qinglin', styleDefaulted: true })
    const rejected = parseGateAndStyle('不能：没有经济价值')
    expect(rejected.allowed).toBe(false)
    expect(rejected.reason).toBe('不能：没有经济价值')
  })

  it('初判问句：判的是这篇的目标读者（不预设币圈）；标的也不默认是币', () => {
    expect(GATE_STYLE_QUESTION).toContain('对这篇的目标读者')
    expect(GATE_STYLE_QUESTION).toContain('不预设是币圈')
    expect(GATE_STYLE_QUESTION).toContain('不直接提到这个标的 ≠ 没有传导')
    expect(GATE_STYLE_QUESTION).toContain('事件 → 中间变量 → 该标的')
    expect(GATE_STYLE_QUESTION).toContain('版面选「深度」')
    expect(GATE_STYLE_QUESTION).toContain('不要回「能：推演型」')
  })

  it('取稿形状：只有 <稿> 标记里的才算稿；过程复述、「没有稿」都不算', () => {
    expect(parseFetchedDraft('没有稿')).toBeUndefined()
    expect(parseFetchedDraft('完成了：白鳞给了三个候选，巳蛇选了第二个，墨鳞写了正文，巳蛇审了两遍。')).toBeUndefined()
    expect(parseFetchedDraft('<稿>\n只有一行\n</稿>')).toBeUndefined()
    expect(parseFetchedDraft(postReply)).toBe(postText)
  })

  it('轮询问句：写完给稿＋结论＋STATE，没写完只回 WAIT，且不出现内部编号', () => {
    const question = draftPollQuestion(groupName)
    expect(question).toContain(groupName)
    expect(question).toContain('这一单写完了吗')
    expect(question).toContain('WAIT')
    expect(question).toContain('<结论>')
    expect(question).toContain('STATE:')
    expect(question).toContain('不要回半个稿')
    expect(question).not.toContain('liuyao')
  })

  it('取稿问句：点名群名、要 <稿> 整篇、附 STATE 进度行，且不出现内部编号', () => {
    const question = draftFetchQuestion(groupName)
    expect(question).toContain(groupName)
    expect(question).toContain('<稿>')
    expect(question).toContain('STATE:')
    expect(question).not.toContain('liuyao')
  })
})

describe('群内进度（STATE）', () => {
  it('四态以外的值归一成 pending；没有 STATE 行就是没给', () => {
    const state = parseGroupState('STATE: 白鳞=done|巳蛇=working|墨鳞=doing')
    expect(state.parsed).toBe(true)
    expect(state.members).toEqual([
      { name: '白鳞', status: 'done' }, { name: '巳蛇', status: 'pending' }, { name: '墨鳞', status: 'doing' }
    ])
    expect(parseGroupState('没有这一行').parsed).toBe(false)
  })

  it('没有 STATE 行也照常投递，只记一条 state-unparsed', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
      const { ctx, delivered } = context(['能：快讯'], {}, (goal) => {
        if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
        if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
        if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
        // 没有 STATE 行：稿照样投，只记一条 state-unparsed。
        if (goal.includes('这一单写完了吗')) return { ok: true, text: `<稿>\n${postText}\n</稿>`, status: 'ok' }
        if (goal.includes('请解散群聊')) return { ok: true, text: 'DISSOLVE:x', status: 'ok' }
        return { ok: false, code: 'timeout' }
      })
      await workflow(ctx as never)
      expect(delivered).toHaveLength(1)
      expect(warns.join('\n')).toContain('state-unparsed')
    } finally {
      console.warn = original
    }
  })
})

describe('群回执与开场', () => {
  it('GROUP: 只认整行；写在句子里不算', () => {
    expect(parseGroupReply('好的\nGROUP:一帖·abc')).toBe('一帖·abc')
    expect(parseGroupReply('我建好了，群名是 GROUP:一帖·abc')).toBeNull()
  })

  it('建群请求带全部成员（宿主＋巳蛇＋五个写手）与群公告全文；群名可读、不含内部编号', () => {
    const names = groupMemberNames().names
    expect(names).toHaveLength(7)
    expect(GROUP_NOTICE).toContain('本群只做这一单')
    // 公告只留这几样（用户 2026-12-12 定的「技能里有的不再抄」，2026-12-13 加回交接那一条）。
    expect(GROUP_NOTICE).toContain('分工：白鳞出三个候选')
    expect(GROUP_NOTICE).toContain('交完自己那步就把下一棒交出去')
    expect(groupName.startsWith('发稿·')).toBe(true)
    // 旧前缀「写帖·」不许再出现在新群名里（2026-12-12 用户改叫「发稿」）。
    expect(groupName).not.toContain('写帖·')
    expect(groupName).toContain('量子偷币')
    for (const fragment of ['liuyao', 'post', '-2026']) expect(groupName).not.toContain(fragment)
  })

  it('公告只留技能里没有的：这单是谁、谁交给谁、下一棒怎么交（≤300 字）', () => {
    expect(GROUP_NOTICE).toContain('本群只做这一单')
    expect(GROUP_NOTICE).toContain('分工：白鳞出三个候选')
    expect(GROUP_NOTICE).toContain('交完自己那步就把下一棒交出去')
    expect(GROUP_NOTICE).toContain('请把 <完整名> 拉进来')
    expect(GROUP_NOTICE.length).toBeLessThanOrEqual(300)
    // 技能/persona 里已有的，公告不再抄（成员完整名清单也在 persona 里）。
    for (const absent of ['小道童一卦：', '白鳞 · 选题', '七条全过', '开工卡', '审稿闸']) {
      expect(GROUP_NOTICE).not.toContain(absent)
    }
    expect(GROUP_NOTICE).not.toContain('@小道童 通知取稿')
  })

  it('开场只放这一单：单号／标题／原文／问题四行，常驻规矩一句都不许重复', () => {
    const goal = buildGroupKickoffRequestGoal({
      groupName: '发稿·abc 09:30', requestKey: 'liuyao-post-1',
      material: '正文：\n一段够长的原文，用来证明开场里放的是原文正文而不是整篇研判。', materialTitle: '申猴 · 重点舆情'
    })
    const lines = goal.split('\n')
    // 四行：单号、标题、原文、问题（指令那行不会被贴进群）。
    expect(lines[1]).toMatch(/^单号：/u)
    expect(lines[2]).toBe('标题：申猴 · 重点舆情')
    expect(lines[3]).toMatch(/^原文：一段够长的原文/u)
    expect(lines[4]).toMatch(/^问题：/u)
    // 凭据后置：开场里不带一次性令牌。
    expect(goal).not.toMatch(/发布凭据：[0-9a-f]{8,}/u)
    // 常驻规矩全部在公告里，开场不再重复（用户 2026-12-12：开场 600 字一半是重复）。
    for (const absent of ['读者·默认', '纪律', '交接链', '群成员全名', '开场结束', '白鳞出 3 个观点候选', '读者视角', '编辑只给']) {
      expect(goal).not.toContain(absent)
    }
    // 只发不等稿：发完立刻回一行。
    expect(goal).toContain('KICKOFF:ok')
    expect(goal).toContain('不要在群里等稿')
    // 2026-12-12 真机：开场发完就没人动——管理员必须当场用 delegate_work 派第一棒给巳蛇。
    expect(goal).toContain('立刻用 delegate_work 把第一棒派出去')
    expect(goal).toContain('「巳蛇 · 新闻编辑部」')
    expect(goal).toContain('已交：开场，请初判')
    expect(goal).toContain('不许把这一棒交给白鳞')
  })
})

/** 建群回什么就用什么名字：两个不同单子拿到不同群名时，回执也必须跟着变。 */
const echoGroupName = (goal: string): OtherReply => {
  const matched = /群名「([^」]+)」/u.exec(goal)
  if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
  if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
  if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
  if (isPoll(goal) || isFinalAsk(goal)) return { ok: true, text: postReply, status: 'ok' }
  if (goal.includes('请解散群聊')) return { ok: true, text: 'DISSOLVE:x', status: 'ok' }
  return { ok: false, code: 'timeout' }
}

const groupOpsOf = (goals: readonly { goal: string }[], marker: string): string[] =>
  goals.filter((entry) => entry.goal.includes(marker)).map((entry) => entry.goal)

describe('一帖一群：一个单号一个群，不碰别人的群、不碰旧群（2026-12-12）', () => {
  it('两个不同 requestKey、同标题、同一分钟：建两个群、群名不同，各自只在自己群里开场', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const first = context(['能：快讯'], { requestKey: 'liuyao-post-a' }, echoGroupName)
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(first.ctx as never)
    const second = context(['能：快讯'], { requestKey: 'liuyao-post-b' }, echoGroupName)
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(second.ctx as never)

    const created = [...groupOpsOf(first.askedOther, '请建一个群聊'), ...groupOpsOf(second.askedOther, '请建一个群聊')]
    expect(created).toHaveLength(2)
    const firstName = /群名「([^」]+)」/u.exec(created[0]!)![1]
    const secondName = /群名「([^」]+)」/u.exec(created[1]!)![1]
    expect(secondName).not.toBe(firstName)
    expect(secondName.startsWith(firstName)).toBe(true)
    // 名字带时分；撞了加数字指纹（两位数字，不是英文长串、不是 requestKey 原文）。
    expect(firstName).toMatch(/\d{2}:\d{2}$/u)
    expect(secondName).toMatch(/-\d{2}$/u)
    for (const name of [firstName, secondName]) expect(name).not.toContain('liuyao')
    // 公告与开场各只发自己的群：两条公告、两条开场，且分别点名各自的群。
    // 2026-12-12 用户定：公告由建群的人顺手设，工作流不再单独发一步。
    const notices = [...groupOpsOf(first.askedOther, '设为群公告'), ...groupOpsOf(second.askedOther, '设为群公告')]
    const kickoffs = [...groupOpsOf(first.askedOther, '发一条开场'), ...groupOpsOf(second.askedOther, '发一条开场')]
    expect(notices).toHaveLength(2)
    expect(kickoffs).toHaveLength(2)
    expect(notices[0]).toContain(firstName)
    expect(notices[1]).toContain(secondName)
    // 各自的群：第二条开场点名第二个群（第二个名字以第一个为前缀，所以只断「点名了谁」）。
    expect(kickoffs[0]).toContain(`群「${firstName}」`)
    expect(kickoffs[1]).toContain(`群「${secondName}」`)
    expect([...board.listGroupNames()].sort()).toEqual([firstName, secondName].sort())
  })

  it('同一 requestKey 重放：只建一个群、名字不变，不再发公告与开场', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const first = context(['能：快讯'], {}, echoGroupName)
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(first.ctx as never)
    const second = context(['能：快讯'], {}, echoGroupName)
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 2_000, quotaWaitMs: 1 })(second.ctx as never)
    expect(groupOpsOf(first.askedOther, '请建一个群聊')).toHaveLength(1)
    expect(groupOpsOf(second.askedOther, '请建一个群聊')).toHaveLength(0)
    expect(groupOpsOf(second.askedOther, '群公告设为')).toHaveLength(0)
    expect(groupOpsOf(second.askedOther, '发一条开场')).toHaveLength(0)
  })

  it('旧命名群（一帖·…）不复用：不往里发公告与开场，另建新群并记下新名字', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    board.createPost({ id: 'liuyao-post-1', originKind: 'news', groupName: '一帖·liuyao-post-old', now: 500 })
    board.appendVersion({
      postId: 'liuyao-post-1', version: 1, title: '旧稿', bodyJson: '{}', bodyText: '旧稿正文',
      contentHash: 'hash-old', origin: 'writer', editor: 'writer'
    })
    const run = context(['能：快讯'], {}, echoGroupName)
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)

    // 老群一个字不碰：没有任何请求点名「一帖·…」。
    expect(run.askedOther.some((entry) => entry.goal.includes('一帖·'))).toBe(false)
    const created = groupOpsOf(run.askedOther, '请建一个群聊')
    expect(created).toHaveLength(1)
    const newName = /群名「([^」]+)」/u.exec(created[0]!)![1]
    expect(newName.startsWith('发稿·')).toBe(true)
    // 记录跟着换到新群（旧群不进任何新请求）。
    expect(board.getPost('liuyao-post-1')!.groupName).toBe(newName)
  })
})

describe('群里结论要进通知（2026-12-12：手机别只收到「没取到」）', () => {
  it('驳回：手机那条带「群里结论：驳回：…」，殿上摘要也带', async () => {
    const { database, workLog } = seeded()
    const { board } = seededBoard()
    const rejectWithVerdict = (goal: string): OtherReply => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      return { ok: true, text: '<结论>驳回：素材里没有 NVDA 的价格读数，链到币没有一环</结论>\n没有稿', status: 'ok' }
    }
    const run = context(['能：快讯'], {}, rejectWithVerdict)
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)

    expect(run.delivered).toHaveLength(0)
    expect(run.reported).toHaveLength(1)
    // 群里「驳回：」是编辑的正常结论 → refused，不是 failed。
    expect(run.reported[0]!.code).toBe('draft-rejected')
    expect(run.reported[0]!.detail).toContain('素材里没有 NVDA 的价格读数')
    const row = database.prepare('select status, payload_json from mi_work_log order by seq desc limit 1').get() as Record<string, unknown>
    expect(row.status).toBe('refused')
    expect((JSON.parse(String(row.payload_json)) as { summary: string }).summary).toContain('素材里没有 NVDA 的价格读数')
  })

  it('结论是「终止：」：仍是 failed，不伪装成编辑驳回', async () => {
    const { database, workLog } = seeded()
    const { board } = seededBoard()
    const terminate = (goal: string): OtherReply => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      return { ok: true, text: '<结论>终止：群里没定下谁来写</结论>\n没有稿', status: 'ok' }
    }
    const run = context(['能：快讯'], {}, terminate)
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    expect(run.reported[0]!.code).toBe('incomplete')
    const row = database.prepare('select status from mi_work_log order by seq desc limit 1').get() as Record<string, unknown>
    expect(row.status).toBe('failed')
  })

  it('结论没交：通知里写「结论未交」，照样报没出稿', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const silent = (goal: string): OtherReply => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      return { ok: true, text: '没有稿', status: 'ok' }
    }
    const run = context(['能：快讯'], {}, silent)
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    expect(run.reported[0]!.detail).toContain('群里结论：结论未交')
  })

  it('成功一单：正文就是稿子，不带结论块', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const withVerdict = (goal: string): OtherReply => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      return { ok: true, text: `<结论>完成</结论>\n${postReply}`, status: 'ok' }
    }
    const run = context(['能：快讯'], {}, withVerdict)
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    expect(run.delivered).toHaveLength(1)
    expect(run.delivered[0]!.text).toBe(postText)
    expect(run.delivered[0]!.text).not.toContain('结论')
  })
})

describe('轮询取稿（2026-12-12 真机：小道童不会等）', () => {
  /** 按「第几次问」决定回什么：写完了才给稿，没写完只回 WAIT。 */
  const pollReply = (replies: readonly string[]) => {
    let polled = 0
    return (goal: string): OtherReply => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('这一单写完了吗')) {
        const text = replies[Math.min(polled, replies.length - 1)]!
        polled += 1
        return { ok: true, text, status: 'ok' }
      }
      return { ok: false, code: 'timeout' }
    }
  }

  it('第 3 次才回稿：前两次 WAIT，第三次取到就投递（不再问第 4、5 次）', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const run = context(['能：快讯'], {}, pollReply(['WAIT', 'WAIT', postReply]))
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)

    expect(run.delivered).toHaveLength(1)
    expect(run.delivered[0]!.text).toBe(postText)
    expect(run.askedOther.filter((entry) => entry.goal.includes('这一单写完了吗'))).toHaveLength(3)
    const polls = run.logged.filter((item) => item.fields.step === 'draft-poll')
    expect(polls.map((item) => item.fields.outcome)).toEqual(['wait', 'wait', 'draft'])
    expect(polls.map((item) => item.fields.attempt)).toEqual([1, 2, 3])
  })

  it('12 次都 WAIT：incomplete、零投递、群保留（不自动解散，人进去还能取）', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const run = context(['能：快讯'], {}, pollReply(['WAIT']))
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)

    expect(run.delivered).toHaveLength(0)
    expect(run.reported.map((entry) => entry.code)).toEqual(['incomplete'])
    // 两次 WAIT 之间隔 60 秒（生产值）；用例注入 1ms，但**次数上限不变**：正好问 12 次就停。
    expect(run.askedOther.filter((entry) => entry.goal.includes('这一单写完了吗'))).toHaveLength(12)
    expect(run.askedOther.some((entry) => entry.goal.includes('请解散群聊'))).toBe(false)
    const polls = run.logged.filter((item) => item.fields.step === 'draft-poll')
    expect(polls.every((item) => item.fields.outcome === 'wait')).toBe(true)
  })

  it('WAIT 与稿混着回：以稿为准，收到稿就停', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const run = context(['能：快讯'], {}, pollReply(['WAIT', '好的', postReply, 'WAIT']))
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    expect(run.delivered).toHaveLength(1)
    // 既不是 WAIT 也不是稿（「好的」）一样算没写完，继续问；稿一到就停，后台的 WAIT 不生效。
    expect(run.askedOther.filter((entry) => entry.goal.includes('这一单写完了吗'))).toHaveLength(3)
    const polls = run.logged.filter((item) => item.fields.step === 'draft-poll')
    expect(polls.map((item) => item.fields.outcome)).toEqual(['wait', 'none', 'draft'])
  })
})

describe('轮询上限与改稿续命（2026-12-12 真机：改稿还在跑，5 分钟就判死了）', () => {
  const scripted = (replies: readonly string[]) => {
    let polled = 0
    return (goal: string): OtherReply => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('这一单写完了吗')) {
        const text = replies[Math.min(polled, replies.length - 1)]!
        polled += 1
        return { ok: true, text, status: 'ok' }
      }
      return { ok: false, code: 'timeout' }
    }
  }

  it('第 8 次才交稿：上限已经够到改稿走完，照样投递', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const run = context(['能：快讯'], {}, scripted([
      'WAIT\nLAST: 青鳞 · 写了个开头', 'WAIT', 'WAIT', 'WAIT', 'WAIT', 'WAIT', 'WAIT', postReply
    ]))
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    expect(run.delivered).toHaveLength(1)
    expect(run.askedOther.filter((entry) => entry.goal.includes('这一单写完了吗'))).toHaveLength(8)
  })

  it('中间两次「要改」不占 12 次上限：改完交稿照样成功', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    // 12 次 WAIT 已经用满，但两次「要改」不计数 → 第 14 次问才拿稿，仍然成功。
    const waits: string[] = Array.from({ length: 10 }, () => 'WAIT')
    const run = context(['能：快讯'], {}, scripted([
      ...waits.slice(0, 4),
      '还不行\nLAST: 巳蛇 · 不过，三处要改',
      ...waits.slice(0, 4),
      '还在改\nLAST: 巳蛇 · 改完再交',
      ...waits.slice(0, 2),
      postReply
    ]))
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    expect(run.delivered).toHaveLength(1)
    // 11 次普通（含取到稿那次）+ 2 次「要改」＝ 13 次问；「要改」那两次不占 12 次上限。
    expect(run.askedOther.filter((entry) => entry.goal.includes('这一单写完了吗'))).toHaveLength(13)
    const polls = run.logged.filter((item) => item.fields.step === 'draft-poll')
    expect(polls[polls.length - 1]!.fields.outcome).toBe('draft')
  })

  it('改稿走不完：12 次后判 incomplete，失败句写「还在改稿（第 N 轮）」，不说没交稿', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const run = context(['能：快讯'], {}, scripted(['WAIT\nLAST: 巳蛇 · 不过，三处要改']))
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    expect(run.delivered).toHaveLength(0)
    expect(run.reported[0]!.detail).toContain('还在改稿（第 6 轮）')
    // 12 次普通 + 最多 6 次续命 = 18 次封顶。
    expect(run.askedOther.filter((entry) => entry.goal.includes('这一单写完了吗'))).toHaveLength(18)
  })

  it('群里一个角色都没发言：报「群里没有动静，可能是 @ 没生效」', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const run = context(['能：快讯'], {}, scripted(['WAIT\nLAST: 无']))
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    expect(run.reported[0]!.detail).toContain('群里没有动静，可能是 @ 没生效')
    // 最后一条是谁说的，进日志（下次能直接看出卡在谁那儿）。
    const polls = run.logged.filter((item) => item.fields.step === 'draft-poll')
    expect(polls).toHaveLength(12)
  })
})

describe('巳蛇自己发（2026-12-12 最小可用：看到已发出就不再重复投递）', () => {
  const publishOther = (reply: string) => (goal: string): OtherReply => {
    const matched = /群名「([^」]+)」/u.exec(goal)
    if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
    if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
    if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
    if (goal.includes('发出去了吗')) return { ok: true, text: reply, status: 'ok' }
    return { ok: false, code: 'timeout' }
  }

  it('看到 PUBLISHED:ok：工作流不投递，殿上记成稿成功', async () => {
    const { database, workLog } = seeded()
    const { board } = seededBoard()
    const run = context(['能：快讯'], {}, publishOther('PUBLISHED:ok\n<结论>完成</结论>\nSTATE: 白鳞=done'))
    await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)

    // 关键：巳蛇自己发了，工作流**一次都不许再投**（否则双发）。
    expect(run.delivered).toHaveLength(0)
    const row = database.prepare('select status, payload_json from mi_work_log order by seq desc limit 1').get() as Record<string, unknown>
    expect(row.status).toBe('succeeded')
    expect(JSON.parse(String(row.payload_json)).summary).toContain('巳蛇自发布')
    // 开场已发出去（发布规则在技能里，不在开场/公告里重复）。
    expect(run.askedOther.some((entry) => entry.goal.includes('发一条开场'))).toBe(true)
  })

  it('群里说「没发出去：原因」：只记账、不中途判死（A：收口只看整单超时）', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const run = context(['能：快讯'], {}, publishOther('PUBLISHFAIL:channel-disabled'))
    await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    expect(run.delivered).toHaveLength(0)
    // 2026-12-12（A）：PUBLISHFAIL 不再把这一单判死，它只是记账；最终收口由整单超时触发。
    expect(run.reported[0]!.code).toBe('incomplete')
    expect(run.reported[0]!.detail).not.toContain('channel-disabled')
  })
})

describe('催办：不能干等，也不能等不到就判死（2026-12-12）', () => {
  const scripted = (replies: readonly string[], publish = false) => {
    let polled = 0
    return (goal: string): OtherReply => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('在群里 @ 那个该动的人')) return { ok: true, text: 'NUDGE:ok', status: 'ok' }
      if (goal.includes(publish ? '发出去了吗' : '这一单写完了吗')) {
        const text = replies[Math.min(polled, replies.length - 1)]!
        polled += 1
        return { ok: true, text, status: 'ok' }
      }
      return { ok: false, code: 'timeout' }
    }
  }
  /** 新口径（12-12）：催办问句必带「没有新增发言」这一句；旧口径「该你动了」已废。 */
  const isNudge = (goal: string): boolean => goal.includes('没有任何新增发言')
  /** 真机时钟要够大：催办门槛含「距上次 ≥3 分钟」，假时钟 1000 会被判太近。 */
  const clockNow = (): number => 1_700_000_000_000


  it('催办之后交稿：照样成功投递', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const run = context(['能：快讯'], {}, scripted(['WAIT', 'WAIT', 'WAIT', 'WAIT', postReply]))
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    expect(run.delivered).toHaveLength(1)
    expect(run.delivered[0]!.text).toBe(postText)
  })

})

describe('审稿闸的证据：没「过」就发要留 warn（2026-12-12 真机没审直发）', () => {
  const runWith = async (reply: string) => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const run = context(['能：快讯'], {}, (goal) => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('发出去了吗')) return { ok: true, text: reply, status: 'ok' }
      return { ok: false, code: 'timeout' }
    })
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(String(line)) }) as never
    try {
      await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    } finally {
      console.warn = original
    }
    return { warns, run }
  }

  it('审稿闸写在技能里：公告/开场都不再抄，规则仍在（公告只留三样）', () => {
    const goal = buildGroupKickoffRequestGoal({ groupName: 'x', requestKey: 'liuyao-post-1', material: '正文：\n一段够长的原文，用来证明开场只放材料。' })
    expect(GROUP_NOTICE).not.toContain('不许调用发布工具')
    expect(GROUP_NOTICE).not.toContain('审稿闸')
    expect(goal).not.toContain('不许调用发布工具')
    // 规则实体在技能里（用户 2026-12-12：技能挂上后公告不再重复）。
    const review = readFileSync('products/market-intelligence/agents/skills/publish-review/SKILL.md', 'utf8')
    expect(review).toContain('再给过或退')
    expect(review).toContain('不合格')
  })

  it('已发出但群里没出现过「过」：记 published-without-review，不改结果', async () => {
    const { warns } = await runWith('PUBLISHED:ok')
    expect(warns.join('\n')).toContain('published-without-review')
  })

  it('发之前群里说过「过」：不记这条 warn', async () => {
    const { warns } = await runWith('审：过\nPUBLISHED:ok')
    expect(warns.join('\n')).not.toContain('published-without-review')
  })
})

describe('一问一答留痕（CHAT）：群里每条发言落进记录（2026-12-12 用户要）', () => {
  it('三轮各带回若干条 → 记录里按顺序累积；「（无）」不追加', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    // 生产里三表由发布工具写；这里先落一行，验证工作流把 CHAT 补进这一版。
    board.createPost({ id: 'liuyao-post-1', originKind: 'news', now: 500 })
    board.appendVersion({
      postId: 'liuyao-post-1', version: 1, title: 'x', bodyJson: '{}', bodyText: 'x',
      contentHash: 'h', origin: 'writer', editor: 'writer'
    })
    const replies = [
      'CARD:ok\nWAIT\nCHAT:\n白鳞 · 三个候选已交\n巳蛇 · 选第二条',
      'WAIT\nCHAT:（无）',
      'WAIT\nCHAT:\n青鳞 · 五段已交\n巳蛇 · 不过，三处要改',
      'PUBLISHED:ok\nCHAT:\n青鳞 · 三处已改\n巳蛇 · 过，已发出'
    ]
    let polled = 0
    const run = context(['能：快讯'], {}, (goal) => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('在群里 @ 那个该动的人')) return { ok: true, text: 'NUDGE:ok', status: 'ok' }
      if (goal.includes('发出去了吗')) {
        const text = replies[Math.min(polled, replies.length - 1)]!
        polled += 1
        return { ok: true, text, status: 'ok' }
      }
      return { ok: false, code: 'timeout' }
    })
    await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)

    const row = boardDb.prepare('select segment_positions_json from publish_post_version limit 1').get() as Record<string, unknown>
    const positions = JSON.parse(String(row.segment_positions_json)) as {
      groupChat: Array<{ round: number; at: number; lines: string[] }>
    }
    const flat = positions.groupChat.flatMap((entry) => entry.lines)
    expect(flat).toEqual([
      '白鳞 · 三个候选已交', '巳蛇 · 选第二条',
      '青鳞 · 五段已交', '巳蛇 · 不过，三处要改',
      '青鳞 · 三处已改', '巳蛇 · 过，已发出'
    ])
    expect(positions.groupChat.map((entry) => entry.round)).toEqual([1, 3, 4])
    // 每轮 draft-poll 带 chatLines（「（无）」那轮是 0，不写字段）。
    const polls = run.logged.filter((item) => item.fields.step === 'draft-poll')
    expect(polls.map((item) => item.fields.chatLines)).toEqual([2, undefined, 2, 2])
  })
})

describe('重复交接留痕：同一人被 @ 两次、交了两遍（2026-12-12 真机 2:02 两次）', () => {
  it('同一人连续两次交相同内容 → 记 duplicate-handoff（不拦发布）', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    let polled = 0
    const replies = [
      'WAIT\nCHAT:\n青鳞 · 标题：加州要 72 小时淘汰「不安全加密协议」，不是在收币\n青鳞 · 标题：加州要 72 小时淘汰「不安全加密协议」，不是在收币',
      'PUBLISHED:ok'
    ]
    const run = context(['能：快讯'], {}, (goal) => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('在群里 @ 那个该动的人')) return { ok: true, text: 'NUDGE:ok', status: 'ok' }
      if (goal.includes('发出去了吗')) { const text = replies[Math.min(polled, replies.length - 1)]!; polled += 1; return { ok: true, text, status: 'ok' } }
      return { ok: false, code: 'timeout' }
    })
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(String(line)) }) as never
    try {
      await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    } finally {
      console.warn = original
    }
    expect(warns.join('\n')).toContain('duplicate-handoff')
  })
})

describe('结构保证：凭据后置＋开工卡（2026-12-12 最后两笔）', () => {
  const run = async (replies: string[]) => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    let polled = 0
    const run = context(['能：快讯'], {}, (goal) => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('请把下面这句原样发到群里')) return { ok: true, text: '好', status: 'ok' }
      if (goal.includes('在群里 @ 那个该动的人')) return { ok: true, text: 'NUDGE:ok', status: 'ok' }
      if (goal.includes('发出去了吗')) { const text = replies[Math.min(polled, replies.length - 1)]!; polled += 1; return { ok: true, text, status: 'ok' } }
      return { ok: false, code: 'timeout' }
    })
    await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    return run
  }

  it('没 PASS:ok：不开凭据、不送凭据进群，判 incomplete', async () => {
    const done = await run(['CARD:ok\nWAIT'])
    const realPass = (goal: string): boolean => goal.includes('请把下面这句原样发到群里') && /发布凭据：[0-9a-f]{8,}/u.test(goal)
    expect(done.askedOther.some((entry) => realPass(entry.goal))).toBe(false)
    expect(done.reported[0]!.code).toBe('incomplete')
  })

  it('PASS:ok 只记账、不再发凭据；随后 PUBLISHED:ok → 记账成功、零投递', async () => {
    const done = await run(['CARD:ok\nWAIT', 'PASS:ok', 'PUBLISHED:ok'])
    // 2026-12-12（A）：凭据拆掉——PASS:ok 只是留痕，群里不该再出现任何凭据消息。
    expect(done.askedOther.some((entry) => entry.goal.includes('请把下面这句原样发到群里'))).toBe(false)
    expect(done.delivered).toHaveLength(0)
    expect(done.reported).toHaveLength(0)
  })

  it('开工卡到第 3 次还没交：收口，失败句写「开工卡没交齐」', async () => {
    const done = await run(['WAIT'])
    expect(done.reported[0]!.detail).toContain('开工卡没交齐')
  })

  it('开场里没有发布凭据（后置了，不再提前发）', () => {
    const goal = buildGroupKickoffRequestGoal({ groupName: '发稿·x 09:30', requestKey: 'liuyao-post-1', material: '标题：X' })
    expect(goal).not.toMatch(/发布凭据：[0-9a-f]{8,}/u)
    expect(goal).not.toContain('publish_channel_post 发（requestKey')
  })
})

describe('失败也能看：殿上摘要末尾带「最后一轮：…」', () => {
  it('轮询里有过发言、最后失败 → 摘要带最后那条', async () => {
    const { database, workLog } = seeded()
    const { board } = seededBoard()
    const run = context(['能：快讯'], {}, (goal) => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('在群里 @ 那个该动的人')) return { ok: true, text: 'NUDGE:ok', status: 'ok' }
      if (goal.includes('发出去了吗')) return { ok: true, text: 'CARD:ok\nWAIT\nCHAT:\n青鳞 · 三处已改，等审', status: 'ok' }
      return { ok: false, code: 'timeout' }
    })
    await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    const row = database.prepare('select payload_json from mi_work_log order by seq desc limit 1').get() as Record<string, unknown>
    const summary = (JSON.parse(String(row.payload_json)) as { summary: string }).summary
    expect(summary).toContain('最后一轮：青鳞 · 三处已改，等审')
  })
})

describe('brief 越界留证据：编辑把内部名写进 brief（2026-12-12 真机）', () => {
  it('CHAT 里出现「申猴／据 ChainCatcher」→ 记 brief-overreach（不拦）', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const run = context(['能：快讯'], {}, (goal) => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('在群里 @ 那个该动的人')) return { ok: true, text: 'NUDGE:ok', status: 'ok' }
      if (goal.includes('发出去了吗')) return { ok: true, text: 'CARD:ok\nWAIT\nCHAT:\n巳蛇 · 出处写申猴 · 重点舆情（据 ChainCatcher）', status: 'ok' }
      return { ok: false, code: 'timeout' }
    })
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(String(line)) }) as never
    try {
      await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    } finally {
      console.warn = original
    }
    expect(warns.join('\n')).toContain('brief-overreach')
  })
})

describe('开工卡留痕进库：论证与心情（2026-12-12 用户问「情绪／论证怎么留痕」）', () => {
  /** 跑一单自发布，只换「交卡那一条回文」；返回板子与 warn 记录。 */
  const publishRun = async (cardReply: string) => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    // 自发布路径的版本行由发布工具写；这里先建好，好让 setVersionTraces 有落点。
    board.createPost({ id: 'liuyao-post-1', state: 'published', originKind: 'reader', now: 1_000 })
    board.appendVersion({
      postId: 'liuyao-post-1', version: 1, title, bodyJson: '{}', bodyText: postText,
      contentHash: 'liuyao-post-1:1', origin: 'writer', editor: 'writer'
    })
    const replies = [`${cardReply}\nWAIT`, 'PASS:ok', 'PUBLISHED:ok']
    let polled = 0
    const run = context(['能：快讯'], {}, (goal) => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('请把下面这句原样发到群里')) return { ok: true, text: '好', status: 'ok' }
      if (goal.includes('在群里 @ 那个该动的人')) return { ok: true, text: 'NUDGE:ok', status: 'ok' }
      if (goal.includes('发出去了吗')) { const text = replies[Math.min(polled, replies.length - 1)]!; polled += 1; return { ok: true, text, status: 'ok' } }
      return { ok: false, code: 'timeout' }
    })
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(String(line)) }) as never
    try {
      await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    } finally {
      console.warn = original
    }
    return { board, warns }
  }

  type Traces = Readonly<{
    arguments?: ReadonlyArray<Readonly<{ n: number; text: string; basis: string; ref: string }>> | null
    assertionOnly?: boolean
    emotion?: Readonly<{ reader: string; author: string; because: string }> | null
  }>

  it('卡里有论证与心情 → 按结构落进这一版的 segment_positions，读口能读回来', async () => {
    const { board } = await publishRun([
      'CARD:ok',
      '论证①：这条只淘汰不安全协议，与收币无关｜依据：素材原文：加州议会提案第 3 条',
      '论证②：他的持仓早不在这批协议里｜依据：读数：该协议 TVL 1.2 亿美元',
      '读者心情：松一口气但觉得被标题骗了',
      '笔者心情：同上，有点恼火',
      '心情依据：币不会因此被动，标题却让他以为要出事'
    ].join('\n'))
    const traces = board.getVersionTraces('liuyao-post-1') as Traces
    expect(traces.arguments).toHaveLength(2)
    expect(traces.arguments?.[0]).toEqual({
      n: 1, text: '这条只淘汰不安全协议，与收币无关', basis: '素材原文', ref: '加州议会提案第 3 条'
    })
    expect(traces.assertionOnly).toBe(false)
    expect(traces.emotion?.reader).toBe('松一口气但觉得被标题骗了')
    expect(traces.emotion?.because).toBe('币不会因此被动，标题却让他以为要出事')
  })

  it('卡里这两项一个字没写 → 存 null 并记 card-incomplete（不替它补）', async () => {
    const { board, warns } = await publishRun('CARD:ok')
    const traces = board.getVersionTraces('liuyao-post-1') as Traces
    expect(traces.arguments).toBeNull()
    expect(traces.emotion).toBeNull()
    expect(warns.join('\n')).toContain('card-incomplete')
  })

  it('论证只有一条 → 照实存一条并标 assertionOnly（＝断言）', async () => {
    const { board } = await publishRun('CARD:ok\n论证①：这条对持仓人没有影响｜依据：事实：24 小时价格未变')
    const traces = board.getVersionTraces('liuyao-post-1') as Traces
    expect(traces.arguments).toHaveLength(1)
    expect(traces.assertionOnly).toBe(true)
  })
})

describe('缺口收口：生产路径的群名落库 ＋ 阶段附注 step（2026-12-12）', () => {
  const selfPublishRun = async (pollReplies: string[]) => {
    const { database, workLog } = seeded()
    const { board } = seededBoard()
    // 生产上 post 行由发布工具建（这里先建好，等价于工具已经写过一次）。
    board.createPost({ id: 'liuyao-post-1', state: 'published', originKind: 'reader', now: 1_000 })
    board.appendVersion({
      postId: 'liuyao-post-1', version: 1, title, bodyJson: '{}', bodyText: postText,
      contentHash: 'liuyao-post-1:1', origin: 'writer', editor: 'writer'
    })
    let polled = 0
    const run = context(['能：快讯'], {}, (goal) => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('请把下面这句原样发到群里')) return { ok: true, text: '好', status: 'ok' }
      if (goal.includes('在群里 @ 那个该动的人')) return { ok: true, text: 'NUDGE:ok', status: 'ok' }
      if (goal.includes('发出去了吗')) { const text = pollReplies[Math.min(polled, pollReplies.length - 1)]!; polled += 1; return { ok: true, text, status: 'ok' } }
      return { ok: false, code: 'timeout' }
    })
    await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })(run.ctx as never)
    const created = run.askedOther.find((entry) => entry.goal.includes('请建一个群聊'))
    const newName = created === undefined ? '' : /群名「([^」]+)」/u.exec(created.goal)![1]!
    // status 是列，不在 payload 里：失败态从列读。
    const rows = database.prepare("select status, payload_json, detail_ref_json from mi_work_log where work_key='askbot:liuyao-post-1' order by seq asc").all() as ReadonlyArray<Record<string, unknown>>
    return { board, rows, newName }
  }

  it('自发布成功：post 行补上群名（不再 NULL），三行分别 accepted／working／final', async () => {
    const done = await selfPublishRun(['CARD:ok\nWAIT', 'PASS:ok', 'PUBLISHED:ok'])
    expect(done.newName.startsWith('发稿·')).toBe(true)
    expect(done.board.getPost('liuyao-post-1')!.groupName).toBe(done.newName)
    const steps = done.rows.map((row) => (JSON.parse(String(row.payload_json)) as { step?: string }).step)
    expect(steps).toEqual(['accepted', 'working', 'final'])
  })

  it('失败也有群名：记录里带 groupName，detailRef 里也带（殿展开能查到稿在哪个群）', async () => {
    const done = await selfPublishRun(['CARD:ok\nWAIT'])
    const last = done.rows.at(-1)!
    const payload = JSON.parse(String(last.payload_json)) as { step?: string; summary?: string }
    expect(String(last.status)).toBe('failed')
    expect(payload.step).toBe('final')
    // 群名进 detailRef（指针），摘要里也要有一句人话「稿子在「<群名>」群里」。
    expect(payload.summary).toContain(done.newName)
    const detailRef = JSON.parse(String(last.detail_ref_json)) as { requestKey?: string; groupName?: string }
    expect(detailRef.requestKey).toBe('liuyao-post-1')
    expect(detailRef.groupName).toBe(done.newName)
  })
})

describe('催办门槛与点名（2026-12-12 真机：催办在人家正干活时插进来，白烧一轮）', () => {
  const runNudge = async (replies: string[], nudgeReply: string) => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    let polled = 0
    const run = context(['能：快讯'], {}, (goal) => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('卡住了') && goal.includes('没有任何新增发言')) return { ok: true, text: nudgeReply, status: 'ok' }
      if (goal.includes('发出去了吗')) { const text = replies[Math.min(polled, replies.length - 1)]!; polled += 1; return { ok: true, text, status: 'ok' } }
      return { ok: false, code: 'timeout' }
    })
    await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => 1_700_000_000_000, quotaWaitMs: 1 })(run.ctx as never)
    return run
  }

  it('上一轮有 CHAT 新增（有人在动）→ 一次都不催', async () => {
    const run = await runNudge(['CARD:ok\nWAIT\nCHAT:\n巳蛇 · 正在写 brief，马上交'], 'NUDGE:ok 青鳞 · 快讯')
    const nudgeGoals = run.askedOther.filter((entry) => entry.goal.includes('没有任何新增发言'))
    expect(nudgeGoals).toHaveLength(0)
  })


  it('门槛是三个与：零新增够了但离上次太近、或最后一条是催办本身、或超次数 → 都不催', () => {
    const base = { quietRounds: 2, nudgeEcho: false, nudges: 0, now: 400_000, lastNudgeAt: 100_000 }
    expect(shouldNudge(base)).toBe(true)
    expect(shouldNudge({ ...base, quietRounds: 1 })).toBe(false)
    expect(shouldNudge({ ...base, lastNudgeAt: base.now - 60_000 })).toBe(false)
    expect(shouldNudge({ ...base, nudgeEcho: true })).toBe(false)
    expect(shouldNudge({ ...base, nudges: 2 })).toBe(false)
  })

  it('同一个对象最多催一次：已催过的人再来一次不算；skip 也不算', () => {
    expect(acceptNudgeTarget([], '青鳞 · 快讯')).toBe(true)
    expect(acceptNudgeTarget(['青鳞 · 快讯'], '青鳞 · 快讯')).toBe(false)
    expect(acceptNudgeTarget(['青鳞 · 快讯'], undefined)).toBe(false)
    expect(parseNudgeReply('NUDGE:skip')).toEqual({ nudged: false })
    expect(parseNudgeReply('NUDGE:ok 巳蛇 · 审稿发帖')).toEqual({ nudged: true, target: '巳蛇 · 审稿发帖' })
  })
})

describe('单号必须传到群里（2026-12-12 真机：号被素材截断吃掉，巳蛇拿时刻乱猜三次 no-order）', () => {
  it('开场第一行带单号，且单号在素材之前；长素材只截素材，单号还在', () => {
    const long = '标题：' + '很长的素材'.repeat(200)
    const goal = buildGroupKickoffRequestGoal({ groupName: '发稿·x 09:30', requestKey: 'liuyao-post-1', material: long })
    // 给人看的是 4 位短号（2026-12-12），完整 requestKey 只留在日志与库里。
    expect(goal).toMatch(/单号：#\w{4}/u)
    // 单号永远在原文之前（真机：号被素材吃掉，巳蛇拿时刻乱猜三次）。
    expect(goal.indexOf('单号：')).toBeLessThan(goal.indexOf('原文：'))
    expect(goal.split('\n').some((line) => line === '[素材已截断]')).toBe(true)
  })

})

describe('缺单号即时救法（2026-12-12 真机：号没传进群，连撞三次 no-order）', () => {
  it('CHAT 里出现 no-order → 下一轮补发【单号】且只补一次；补发后 PUBLISHED:ok 照常成功', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    let polled = 0
    const replies = ['CARD:ok\nWAIT\nCHAT:\n巳蛇 · publish 回 no-order，请给我准确单号', 'CARD:ok\nWAIT\nCHAT:\n巳蛇 · 还是 no-order', 'PUBLISHED:ok']
    const run = context(['能：快讯'], {}, (goal) => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('请把下面这句原样发到群里')) return { ok: true, text: '好', status: 'ok' }
      if (goal.includes('发出去了吗')) { const text = replies[Math.min(polled, replies.length - 1)]!; polled += 1; return { ok: true, text, status: 'ok' } }
      return { ok: false, code: 'timeout' }
    })
    await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => 1_700_000_000_000, quotaWaitMs: 1 })(run.ctx as never)
    const resend = run.askedOther.filter((entry) => entry.goal.includes('【单号】'))
    expect(resend).toHaveLength(1)
    expect(resend[0]!.goal).toMatch(/【单号】#\w{4}/u)
    const logs = run.logged.filter((item) => item.fields.step === 'order-id-resent')
    expect(logs).toHaveLength(1)
    expect(run.reported).toHaveLength(0)
  })
})

describe('空答不等于群里没动静（2026-12-12 真机：两次轮询就判死，群里其实有候选）', () => {
  const runBlind = async (replies: string[], warnsInto: string[]) => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    let polled = 0
    const run = context(['能：快讯'], {}, (goal) => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('请把下面这句原样发到群里')) return { ok: true, text: '好', status: 'ok' }
      if (goal.includes('发出去了吗')) { const text = replies[Math.min(polled, replies.length - 1)]!; polled += 1; return { ok: true, text, status: 'ok' } }
      return { ok: false, code: 'timeout' }
    })
    const original = console.warn
    console.warn = ((line: string) => { warnsInto.push(String(line)) }) as never
    try {
      await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => 1_700_000_000_000, quotaWaitMs: 1 })(run.ctx as never)
    } finally {
      console.warn = original
    }
    return run
  }

  it('两次空答 → 继续轮询、不收口；后面 PUBLISHED:ok 照样成功', async () => {
    const warns: string[] = []
    const run = await runBlind(['', '', 'PUBLISHED:ok'], warns)
    const polls = run.askedOther.filter((entry) => entry.goal.includes('发出去了吗'))
    expect(polls.length).toBeGreaterThanOrEqual(3)
    expect(run.reported).toHaveLength(0)
  })

  it('群里有发言但宿主回「暂无其他回应」→ 记 host-blind（warn），且不说「群里没有动静」', async () => {
    const warns: string[] = []
    const run = await runBlind(['CARD:ok\nWAIT\nCHAT:\n白鳞 · 交三个候选\n暂无其他回应'], warns)
    expect(warns.join('\n')).toContain('host-blind')
    if (run.reported.length > 0) expect(run.reported[0]!.detail).not.toContain('群里没有动静')
  })

  it('连续 12 次「明确 WAIT + 零发言」才收口，失败句才是「群里没有动静」', async () => {
    const warns: string[] = []
    const run = await runBlind(['CARD:ok\nWAIT'], warns)
    expect(run.reported).toHaveLength(1)
    expect(run.reported[0]!.detail).toContain('群里没有动静')
  })
})

describe('单号可读化（2026-12-12：人看 4 位短号，机器用完整 requestKey）', () => {
  it('同一单永远同一个短号；形如 #XXXX（4 位大写，去 I／O）', () => {
    const once = shortOrderId('liuyao-post-waller-supply-shocks-20261212')
    const twice = shortOrderId('liuyao-post-waller-supply-shocks-20261212')
    expect(once).toBe(twice)
    expect(once).toMatch(/^#[0-9A-HJ-NP-Z]{4}$/u)
    expect(shortOrderId('post-other-20261212')).not.toBe(once)
  })
})

describe('初判超时（2026-12-13 真机：45 秒把巳蛇掐掉，ms=45004）', () => {
  it('长问用 120 秒那一档：初判与审稿；建群 90 秒、其余 45 秒都不变', () => {
    // 档位只在一处定义：LONG_QUESTION_STEPS。
    expect([...LONG_QUESTION_STEPS].sort()).toEqual(['初判+版面', '审稿'])
    // 长问那一档复用大纲那一问的 120 秒，不新加常量。
    expect(OUTLINE_TIMEOUT_MS).toBe(120_000)
    expect(POST_QUESTION_TIMEOUT_MS).toBe(45_000)
    expect(POST_GROUP_CREATE_TIMEOUT_MS).toBe(90_000)
  })

  it('不再拿 inFlightTurns 假判「目标在忙」（那是读者回合、恒为 1）；超时时如实记「无判据」', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1, questionTimeoutMs: 1 })
    const { ctx, logged } = context([], {
      inFlightTurns: () => 1,
      ask: async () => new Promise<string>(() => undefined)
    })
    await workflow(ctx as never)
    // 照常发问、照常超时；不许再出现那种「等它空出来」的假等待，也不再写 wait-busy。
    expect(logged.some((entry) => entry.fields.step === 'wait-busy')).toBe(false)
    expect(logged.some((entry) => entry.fields.step === 'busy-probe-unavailable')).toBe(true)
  })

  it('初判超时后同一问再问一次（只一次），仍超时才判失败', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1, questionTimeoutMs: 1 })
    // 一问就不回：模拟「排在上一轮后面、等不到」。
    const { ctx, asked, reported, logged } = context([], {
      ask: async (text: string) => { asked.push(text); return new Promise<string>(() => undefined) }
    })
    await workflow(ctx as never)
    // 重问一次：两次问句一模一样，且日志里留了 -retry 这一行。
    expect(asked).toHaveLength(2)
    expect(logged.some((entry) => entry.fields.step === '初判+版面-retry')).toBe(true)
    expect(reported).toHaveLength(1)
  })

  it('超时那句话写清「问了谁、等了多久、没回」，不出现「已受理」这种以为送到了的词', () => {
    const silent = postTimeoutSentence({ step: '初判+版面', target: '巳蛇 · 新闻编辑部', waitedMs: 120_000 })
    expect(silent).toContain('巳蛇 · 新闻编辑部')
    expect(silent).toContain('120 秒')
    expect(silent).toContain('没回初判')
    expect(silent).not.toContain('已受理')
    // 另一种：它在跑上一轮 —— 必须分开说，不许合成「没回」。
    const busy = postTimeoutSentence({ step: '初判+版面', target: '巳蛇 · 新闻编辑部', waitedMs: 120_000, busy: true })
    expect(busy).toContain('正在跑上一轮')
    expect(busy).not.toContain('没回初判')
    expect(busy).not.toContain('已受理')
  })
})

describe('§12.6 终态那句带用时（2026-12-13 用户定）', () => {
  it('成功收口那一行写下「用时 N 秒」，且只在这一行里', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
    const { ctx } = context(['能：快讯'])
    await workflow(ctx as never)
    const items = workLog.detail('askbot:liuyao-post-1').items
    const last = items[items.length - 1]!
    expect(last.summary ?? '').toContain('用时')
    // 同一 workKey 只一条演进链：不因为补用时多出一行。
    expect(items.filter((item) => (item.summary ?? '').includes('用时'))).toHaveLength(1)
  })
})

describe('换号提示只回模型（2026-12-13 Chief 批的第二出口）', () => {
  it('同一 requestKey 二次派发：模型收到「换 -r2」，读者通道一条都不多发', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
    const { ctx, delivered, logged } = context(['能：快讯'])
    const notices: string[] = []
    ;(ctx as unknown as { notifyCallerOnly?: (text: string) => void }).notifyCallerOnly = (text: string) => { notices.push(text) }
    await workflow(ctx as never)
    const deliveredFirst = delivered.length
    // 同一个会话里再派一次同号。
    await workflow({ ...ctx, notifyCallerOnly: (text: string) => { notices.push(text) } } as never)

    // 模型可见：带旧 key 与建议的新 key。
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('liuyao-post-1')
    expect(notices[0]).toContain('liuyao-post-1-r2')
    // 读者侧：第二次一点没多投。
    expect(delivered.length).toBe(deliveredFirst)
    // 记录里有 rekey-hint 这一行。
    expect(logged.some((entry) => entry.fields.step === 'rekey-hint')).toBe(true)
  })
})

describe('角色自己接龙（2026-12-13 用户定：主线不再靠巡检逐棒派）', () => {
  it('没有任何「派活」成功，只要群里自己把稿交出来，工作流照样收到并发出去', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_000, quotaWaitMs: 1 })
    // 宿主对「派活类」请求一律超时：相当于没人巡检、没人逐棒派；群里靠角色自己接力。
    const { ctx, delivered, reported } = context(['能：快讯'], {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('这一单写完了吗') || goal.includes('发出去了吗') || goal.includes('巡检一次')) return { ok: true, text: postReply, status: 'ok' }
      return { ok: false, code: 'timeout' }
    })
    await workflow(ctx as never)
    // 稿到了就发：不依赖任何一次派活。
    expect(reported).toHaveLength(0)
    expect(delivered).toHaveLength(1)
  })
})

describe('巡检与收口通知（2026-12-12：每次轮询＝一次巡检；退出前告诉群）', () => {
  it('巡检不再派活（2026-12-13 用户：没价值的限制去掉）：问题里不许再要人逐棒派', () => {
    const question = publishPollQuestion('发稿·x 09:30', 0)
    // 链由角色自己接龙：巡检只看、只报，不判断下一棒归谁、不发【开工】、不派人。
    expect(question).not.toContain('如果下一棒的人还没动')
    // 「不要发【开工】」这句话要留着（明说不要），但不能出现「发一行【开工】」这种指令。
    expect(question).not.toContain('发一行【开工】')
    expect(question).toContain('只看不派')
  })

  it('工作流不再单独催办：整轮没有 draft-nudge 调用（@ 由巡检负责）', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const run = context(['能：快讯'], {}, (goal) => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('这一单写完了吗')) return { ok: true, text: 'WAIT', status: 'ok' }
      return { ok: false, code: 'timeout' }
    })
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_700_000_000_000, quotaWaitMs: 1 })(run.ctx as never)
    expect(run.logged.filter((item) => item.fields.step === 'draft-nudge')).toHaveLength(0)
  })

  it('判结束时先告诉群「本单结束」（不然群会一直等下一样永远不会来的东西）', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const run = context(['能：快讯'], {}, (goal) => {
      const matched = /群名「([^」]+)」/u.exec(goal)
      if (goal.includes('请建一个群聊') && matched !== null) return { ok: true, text: `GROUP:${matched[1]}`, status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('这一单写完了吗')) return { ok: true, text: 'CARD:ok\nWAIT', status: 'ok' }
      return { ok: true, text: '好', status: 'ok' }
    })
    await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_700_000_000_000, quotaWaitMs: 1 })(run.ctx as never)
    const endGoal = run.askedOther.find((entry) => entry.goal.includes('【本单结束】'))
    expect(endGoal).toBeDefined()
    expect(endGoal!.goal).toContain('不要再等凭据')
  })
})

describe('建群慢：90 秒闸＋补问（2026-12-12 真机 group-create failed ms=40014，群其实建成了）', () => {
  const runGroup = async (createReply: 'timeout' | string, probeReplies: readonly string[], warns: string[] = []) => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    let created = false
    let probed = 0
    const run = context(['能：快讯'], {}, (goal) => {
      if (goal.includes('请建一个群聊')) {
        if (!created) { created = true; return createReply === 'timeout' ? { ok: false, code: 'timeout' } : { ok: true, text: createReply, status: 'ok' } }
        return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      }
      if (goal.includes('群建好了吗')) { const text = probeReplies[Math.min(probed, probeReplies.length - 1)]!; probed += 1; return { ok: true, text, status: 'ok' } }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('这一单写完了吗')) return { ok: true, text: 'WAIT', status: 'ok' }
      return { ok: false, code: 'timeout' }
    })
    const original = console.warn
    console.warn = ((line: string) => { warns.push(String(line)) }) as never
    try {
      await createPostWorkflow({ pollIntervalMs: 1, workLog, board, now: () => 1_700_000_000_000, quotaWaitMs: 1 })(run.ctx as never)
    } finally { console.warn = original }
    return run
  }

  it('建群单问闸是 90 秒（不是 45）', () => {
    expect(GROUP_CREATE_TIMEOUT_MS).toBe(90_000)
  })

  it('一次就回 GROUP：不补问', async () => {
    const run = await runGroup('GROUP:发稿·x 09:30', ['NONE'])
    expect(run.askedOther.filter((entry) => entry.goal.includes('群建好了吗'))).toHaveLength(0)
  })

  it('超时后补问回 GROUP：当成功继续，并记 group-late-receipt', async () => {
    const warns: string[] = []
    const run = await runGroup('timeout', ['GROUP:发稿·x 09:30'], warns)
    expect(run.askedOther.filter((entry) => entry.goal.includes('群建好了吗'))).toHaveLength(1)
    expect(warns.join('\n')).toContain('group-late-receipt')
  })

  it('补问回 NONE：建群失败、这单不继续', async () => {
    const run = await runGroup('timeout', ['NONE'])
    expect(run.askedOther.some((entry) => entry.goal.includes('群公告设为'))).toBe(false)
    expect(run.reported[0]!.detail).toContain('群没建起来')
  })
})

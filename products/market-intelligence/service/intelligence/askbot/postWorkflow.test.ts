import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { agentRoles, writerRoles } from '../../../contracts/agentRoles'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { createWorkLogStore } from '../store/workLogStore'
import {
  GATE_QUESTION, QUESTION_IDENTITY, QUESTION_PROCESS, QUESTION_RECEIPT, QUESTION_TITLE, STYLE_QUESTION,
  buildGroupRequestGoal, createPostWorkflow, parseWriterSegments, writerPrompt
} from './postWorkflow'
import { GROUP_NOTICE, groupMemberNames, parseGroupReply } from './publishGroupRequest'

/** 分段问答：闸 → 版面 → 建群 → 标题/身份 → 派写手（四段一次）→ 回执 → 过程 → 解散群。 */
function seeded() {
  const database = new DatabaseSync(':memory:')
  return { database, workLog: createWorkLogStore(database) }
}

function seededBoard() {
  const database = new DatabaseSync(':memory:')
  return { database, board: createPublishBoardStore(database, () => 1_000) }
}

const title = '量子偷币 21 秒，机器一台都没有'
const identity = '我这种拿 SOL 的人，只关心 2027 年交不交得出'
const fact = '谷歌那份论文估计 21 秒能找回私钥，机器今天不存在。'
const opinion = '抗量子已经是机构入场券。'
const forecast = '接下来盯 2027 年 3 月 31 日主网交付。'
const hook = '你手上那点 SOL，是现在迁，还是等主网上了抗量子？'
const receipt = [
  '爆点：21 秒破私钥，机器一台都没有',
  '判断：抗量子是机构入场券',
  '依据：CoinDesk 12-09；链上 130 亿美元稳定币',
  '反证：机器不存在，工作组只是测试',
  '失效条件：2027-03-31 主网没上抗量子',
  '身份：拿 SOL 的人，关心 2027 交付'
].join('\n')
const process = '过程：先判选题，再定身份。'
const writerText = ['[[事实]]', fact, '[[观点]]', opinion, '[[预判]]', forecast, '[[钩子]]', hook].join('\n')
const body = [title, `${fact}\n${identity}`, opinion, forecast, hook].join('\n\n')
const groupName = '一帖·liuyao-post-1'

type OtherReply = { ok: true; text: string; status: 'ok' | 'empty' } | { ok: false; code: string }

function defaultOther(goal: string): OtherReply {
  if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
  if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok', status: 'ok' }
  if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
  if (goal.includes('请解散群聊')) return { ok: true, text: `DISSOLVE:${groupName}`, status: 'ok' }
  return { ok: true, text: writerText, status: 'ok' }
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
      materialTitle: '量子偷币 21 秒，机器一台都没有',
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

const successAnswers = ['能', '快讯', title, identity]

describe('分段问答（Q0–Q8）', () => {
  it('建群成功：GROUP: 整行被认、记 group_name，投一次、writer 有值、发完解散', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, asked, askedOther, delivered, reported, logged } = context([...successAnswers, receipt, process])
    await workflow(ctx as never)

    // 每一问都带同一段上下文（goal 原文＋素材），不许再是孤立问题。
    expect(asked).toHaveLength(6)
    for (const question of asked) {
      expect(question.startsWith('这条对持币的人意味着什么')).toBe(true)
      expect(question).toContain('——以上是这一单的全部材料。')
    }
    expect(asked[0]).toContain(GATE_QUESTION)
    expect(asked[1]).toContain(STYLE_QUESTION)
    expect(asked[2]).toContain(QUESTION_TITLE)
    expect(asked[3]).toContain(QUESTION_IDENTITY)
    expect(asked[4]).toContain(QUESTION_RECEIPT)
    expect(asked[5]).toContain(QUESTION_PROCESS)

    expect(reported).toHaveLength(0)
    expect(delivered).toHaveLength(1)
    expect(delivered[0]!.text).toBe(body)

    // 五个跨 bot 调用：建群、设群公告、群内开场、派写手、解散。
    expect(askedOther).toHaveLength(5)
    expect(askedOther[0]!.botName).toBe('小道童一卦')
    expect(askedOther[0]!.goal).toBe(buildGroupRequestGoal('liuyao-post-1', groupMemberNames().names))
    // 建群成员点名：宿主＋巳蛇＋四个写手（真机漏过小弟）。
    expect(askedOther[0]!.goal).toContain('群成员：小道童一卦、巳蛇 · 审稿发帖、白鳞 · 选题、青鳞 · 快讯、墨鳞 · 深度、金鳞 · 盘口')
    // 每个任务群都要有公告：设群公告那一步带上公告全文。
    expect(askedOther[1]!.botName).toBe('小道童一卦')
    expect(askedOther[1]!.goal).toContain(`群「${groupName}」`)
    expect(askedOther[1]!.goal).toContain('本群只为这一单')
    expect(askedOther[1]!.goal).toContain(GROUP_NOTICE)
    // 群建完不能是空壳：宿主在群里发一条开场，素材与问题原样贴进去。
    expect(askedOther[2]!.botName).toBe('小道童一卦')
    expect(askedOther[2]!.goal).toContain(`群「${groupName}」`)
    expect(askedOther[2]!.goal).toContain('这单要写一篇帖子。')
    expect(askedOther[2]!.goal).toContain('这条对持币的人意味着什么')
    expect(askedOther[3]!.botName).toBe('青鳞 · 快讯')
    expect(askedOther[4]!.botName).toBe('小道童一卦')
    expect(askedOther[4]!.goal).toContain('DISSOLVE')

    const post = boardDb.prepare('select group_name, group_fallback from publish_post').get() as Record<string, unknown>
    expect(post.group_name).toBe(groupName)
    expect(post.group_fallback).toBe(0)
    const version = boardDb.prepare('select writer, writer_fallback, judgment from publish_post_version').get() as Record<string, unknown>
    expect(version.writer).toBe('publish-writer-qinglin')
    expect(version.writer_fallback).toBe(0)
    expect(version.judgment).toBe('抗量子是机构入场券')

    // 建群/解散两步都留痕。
    const steps = new Set(logged.map((item) => item.fields.step))
    expect(steps.has('group-create')).toBe(true)
    expect(steps.has('group-dissolve')).toBe(true)

    // 殿上那格：对象＝「关于〈素材标题〉的帖子」，摘要两行（判断＋已交回），都不是空 {}。
    const workRow = database.prepare('select title_params_json, payload_json from mi_work_log').get() as Record<string, unknown>
    const params = JSON.parse(String(workRow.title_params_json)) as { object: string }
    expect(params.object).toBe(`关于〈${title}〉的帖子`)
    // 前缀「写帖 · 」由界面拼；库里存了会变成「写帖 · 写帖 · …」。
    expect(params.object).not.toContain('写帖')
    const workPayload = JSON.parse(String(workRow.payload_json)) as { summary: string; processText: string }
    expect(workPayload.summary).toBe('抗量子是机构入场券\n已交回')
    expect(workPayload.summary.split('\n')).toHaveLength(2)
  })

  it('单问挂住：45 秒闸到点回 timeout，并说清卡在哪一步', async () => {
    const { database, workLog } = seeded()
    const { ctx, delivered, reported, logged } = context(['能'], {
      // Q0 正常回、Q0.5 永不返回——真机 16:12 那单就是这个形状。
      askWithStatus: async (text: string) => (text.includes(GATE_QUESTION)
        ? { text: '能', status: 'ok' as const }
        : await new Promise<never>(() => {}))
    })
    const workflow = createPostWorkflow({ workLog, questionTimeoutMs: 20, totalBudgetMs: 10_000 })
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported.map((entry) => entry.code)).toContain('timeout')
    // 读者要看得懂停在哪：detail 带步骤中文名，日志里也有一行 timeout。
    expect(reported.find((entry) => entry.code === 'timeout')!.detail).toContain('选版面')
    expect(logged.some((line) => line.fields.step === 'Q0.5' && line.fields.outcome === 'timeout')).toBe(true)
    // 失败也留一行：殿上不能空白（失败也必须有摘要）。
    const failed = database.prepare('select status, payload_json from mi_work_log').get() as Record<string, unknown>
    expect(failed.status).toBe('failed')
    expect(JSON.parse(String(failed.payload_json)).summary).toBe('失败 · 卡在「选版面」')
  })

  it('失败路径也解散群：建过群就散（失败只记日志）', async () => {
    const { workLog } = seeded()
    const { ctx, askedOther, reported } = context(
      ['能'],
      {
        askWithStatus: async (text: string) => (text.includes(GATE_QUESTION)
          ? { text: '能', status: 'ok' as const }
          : await new Promise<never>(() => {}))
      },
      (goal: string) => {
        if (goal.includes('请建一个群聊')) return { ok: true as const, text: `GROUP:${groupName}`, status: 'ok' as const }
        return { ok: false as const, code: 'timeout' }
      }
    )
    const workflow = createPostWorkflow({ workLog, questionTimeoutMs: 20, totalBudgetMs: 10_000 })
    await workflow(ctx as never)
    expect(reported.map((entry) => entry.code)).toContain('timeout')
    const goals = askedOther.map((entry) => entry.goal)
    expect(goals.some((goal) => goal.includes('请建一个群聊'))).toBe(true)
    expect(goals.some((goal) => goal.includes('请解散群聊'))).toBe(true)
  })

  it('设公告失败：群照建、帖照发，只记 askbot-group-notice-failed', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
      const { ctx, delivered, reported } = context([...successAnswers, receipt, process], {}, (goal) => {
        if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
        if (goal.includes('群公告设为')) return { ok: false, code: 'timeout' }
        if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
        if (goal.includes('请解散群聊')) return { ok: true, text: 'DISSOLVE:x', status: 'ok' }
        return { ok: true, text: writerText, status: 'ok' }
      })
      await workflow(ctx as never)
      expect(reported).toHaveLength(0)
      expect(delivered[0]!.text).toBe(body)
      expect(warns.join('\n')).toContain('askbot-group-notice-failed')
      const post = boardDb.prepare('select group_name from publish_post').get() as Record<string, unknown>
      expect(post.group_name).toBe(groupName)
    } finally {
      console.warn = original
    }
  })

  it('开场失败：群名照记、帖照发，只记 askbot-group-kickoff-failed', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
      const { ctx, delivered, reported } = context([...successAnswers, receipt, process], {}, (goal) => {
        if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
        if (goal.includes('发一条开场')) return { ok: false, code: 'timeout' }
        if (goal.includes('请解散群聊')) return { ok: true, text: 'DISSOLVE:x', status: 'ok' }
        return { ok: true, text: writerText, status: 'ok' }
      })
      await workflow(ctx as never)
      expect(reported).toHaveLength(0)
      expect(delivered[0]!.text).toBe(body)
      expect(warns.join('\n')).toContain('askbot-group-kickoff-failed')
      const post = boardDb.prepare('select group_name from publish_post').get() as Record<string, unknown>
      expect(post.group_name).toBe(groupName)
    } finally {
      console.warn = original
    }
  })

  it('角色表缺一个写手：照常建群（成员少一个）、记 warn、帖照发', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const roles = [...agentRoles, ...writerRoles].filter((role) => role.agentId !== 'publish-writer-bailin')
      const workflow = createPostWorkflow({ workLog, board, now: () => 1_000, roles })
      const { ctx, askedOther, delivered } = context([...successAnswers, receipt, process])
      await workflow(ctx as never)
      expect(delivered[0]!.text).toBe(body)
      expect(askedOther[0]!.goal).toContain('青鳞 · 快讯')
      expect(askedOther[0]!.goal).not.toContain('白鳞 · 选题')
      expect(warns.join('\n')).toContain('askbot-group-member-unmapped')
    } finally {
      console.warn = original
    }
  })

  it('正常路径：四段由写手写，巳蛇不代笔（它那几问里没有写手提示词，fallback=0）', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, asked, askedOther, delivered } = context([...successAnswers, receipt, process])
    await workflow(ctx as never)
    // 写手真被派了，且只有一次（一次要四段）；群那几步的 askOther 不掺进来。
    const writerCalls = askedOther.filter((entry) => entry.goal.includes('[[事实]]'))
    expect(writerCalls).toHaveLength(1)
    // 巳蛇自己那几问里，不许出现写手提示词（出现＝它在代笔）。
    expect(asked.some((question) => question.includes('[[事实]]'))).toBe(false)
    const version = boardDb.prepare('select writer, writer_fallback from publish_post_version').get() as Record<string, unknown>
    expect(version.writer).toBe('publish-writer-qinglin')
    expect(version.writer_fallback).toBe(0)
    expect(delivered).toHaveLength(1)
  })

  it('建群失败（没有 GROUP: 整行）：group_fallback=1，帖照发', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, delivered } = context([...successAnswers, receipt, process], {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: '好的，我建了一个群', status: 'ok' }
      if (goal.includes('请解散群聊')) return { ok: true, text: 'DISSOLVE:x', status: 'ok' }
      return { ok: true, text: writerText, status: 'ok' }
    })
    await workflow(ctx as never)
    expect(delivered[0]!.text).toBe(body)
    const post = boardDb.prepare('select group_name, group_fallback from publish_post').get() as Record<string, unknown>
    expect(post.group_name).toBeNull()
    expect(post.group_fallback).toBe(1)
  })

  it('解散失败：不影响投递结果', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, delivered, reported } = context([...successAnswers, receipt, process], {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
      if (goal.includes('请解散群聊')) return { ok: false, code: 'timeout' }
      return { ok: true, text: writerText, status: 'ok' }
    })
    await workflow(ctx as never)
    expect(reported).toHaveLength(0)
    expect(delivered[0]!.text).toBe(body)
  })

  it('重放：不重复建群、不新增行', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const answers = [...successAnswers, receipt, process]
    const first = context(answers)
    await createPostWorkflow({ workLog, board, now: () => 1_000 })(first.ctx as never)
    const second = context(answers)
    await createPostWorkflow({ workLog, board, now: () => 2_000 })(second.ctx as never)
    const creates = [...first.askedOther, ...second.askedOther].filter((goal) => goal.goal.includes('请建一个群聊'))
    expect(creates).toHaveLength(1)
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 1 })
    for (const table of ['publish_post', 'publish_post_version', 'publish_delivery_attempt']) {
      expect(boardDb.prepare(`select count(*) as c from ${table}`).get(), table).toEqual({ c: 1 })
    }
  })

  it('写手超时：保底问巳蛇，writer_fallback=1，仍 delivered', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, asked, delivered } = context([...successAnswers, writerText, receipt, process], {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
      if (goal.includes('请解散群聊')) return { ok: true, text: `DISSOLVE:${groupName}`, status: 'ok' }
      return { ok: false, code: 'timeout' }
    })
    await workflow(ctx as never)
    expect(delivered[0]!.text).toBe(body)
    expect(asked.some((question) => question.includes('[[事实]]'))).toBe(true)
    const version = boardDb.prepare('select writer, writer_fallback from publish_post_version').get() as Record<string, unknown>
    expect(version.writer).toBeNull()
    expect(version.writer_fallback).toBe(1)
  })

  it('段数不对：保底，writer_fallback=1', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, delivered } = context([...successAnswers, writerText, receipt, process], {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
      if (goal.includes('请解散群聊')) return { ok: true, text: 'DISSOLVE:x', status: 'ok' }
      return { ok: true, text: '[[事实]]\n只有一段', status: 'ok' }
    })
    await workflow(ctx as never)
    expect(delivered[0]!.text).toBe(body)
  })

  it('递归被拒（nested-ask-bot）：保底，整单不失败', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, delivered, reported } = context([...successAnswers, writerText, receipt, process], {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
      if (goal.includes('请解散群聊')) return { ok: true, text: 'DISSOLVE:x', status: 'ok' }
      return { ok: false, code: 'nested-ask-bot' }
    })
    await workflow(ctx as never)
    expect(reported).toHaveLength(0)
    expect(delivered[0]!.text).toBe(body)
  })

  it('写手与保底都拿不到四段：incomplete，零投递零记录', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, delivered, reported } = context(['能', '快讯', title, identity, '没有标记的一段'], {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
      if (goal.includes('请解散群聊')) return { ok: true, text: 'DISSOLVE:x', status: 'ok' }
      return { ok: false, code: 'timeout' }
    })
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported).toEqual([{ code: 'incomplete' }])
    const failed = database.prepare('select status, payload_json from mi_work_log').get() as Record<string, unknown>
    expect(failed.status).toBe('failed')
    expect(JSON.parse(String(failed.payload_json)).summary).toBe('失败 · 卡在「写正文四段」')
    expect(boardDb.prepare('select count(*) as c from publish_post').get()).toEqual({ c: 0 })
  })

  it('闸回「不行」：驳回，零投递，不建群', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 1_000 })
    const { ctx, delivered, reported, askedOther } = context(['不行'])
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported).toEqual([{ code: 'draft-rejected', detail: '不行' }])
    expect(askedOther).toHaveLength(0)
    // 驳回是有结论的拒绝：留一行 refused，摘要不说「卡在」。
    const rejected = database.prepare('select status, payload_json from mi_work_log').get() as Record<string, unknown>
    expect(rejected.status).toBe('refused')
    expect(JSON.parse(String(rejected.payload_json)).summary).toBe('未交回 · 不能：不行')
  })

  it('Q0 问句写清初判两条：爆点＋钱上的价值（断唯一句）', () => {
    // 用户 2026-12-11：初判就是这一关；问句不写清这两条，它不知道该判什么。
    expect(GATE_QUESTION).toContain('有没有一个让人想点开的点')
    expect(GATE_QUESTION).toContain('钱上的价值')
    // 判据不变：仍只认一个「能」字（不读散文）。
    expect(GATE_QUESTION).toContain('只回一个「能」字')
  })

  it('初判说「不能：没有经济价值」：驳回、零投递、不建群，记录写 refused', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 1_000 })
    const { ctx, delivered, reported, askedOther } = context(['不能：没有经济价值'])
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported).toEqual([{ code: 'draft-rejected', detail: '不能：没有经济价值' }])
    expect(askedOther).toHaveLength(0)
    const row = database.prepare('select status, title_params_json from mi_work_log').get() as Record<string, unknown>
    expect(row.status).toBe('refused')
    expect((JSON.parse(String(row.title_params_json)) as { object: string }).object).toBe(`关于〈${title}〉的帖子`)
  })

  it('标题空两次：incomplete，零投递', async () => {
    const { workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 1_000 })
    const { ctx, delivered, reported } = context(['能', '快讯', '', '', identity])
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported).toEqual([{ code: 'incomplete' }])
  })

  it('缺素材标题：对象降级「一条推送的帖子」并记原因，不写空值', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 1_000 })
    const { ctx } = context([...successAnswers, receipt, process], { materialTitle: undefined })
    await workflow(ctx as never)
    const row = database.prepare('select title_params_json, payload_json from mi_work_log').get() as Record<string, unknown>
    const params = JSON.parse(String(row.title_params_json)) as { object: string }
    expect(params.object).toBe('一条推送的帖子')
    expect(JSON.parse(String(row.payload_json)).objectFallback).toBe('material-title-missing')
  })

  it('版面回「深度」：派给墨鳞，深度写法在 prompt 里', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, askedOther } = context(['能', '深度\n政策类，从日期进', title, identity, receipt, process])
    await workflow(ctx as never)
    const writerCall = askedOther.find((goal) => goal.botName === '墨鳞 · 深度')
    expect(writerCall).toBeDefined()
    expect(writerPrompt('x', 'molin')).toContain('350–450 字')
  })

  it('版面回「随便」两次：默认青鳞，styleDefaulted:true', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, asked } = context(['能', '随便', '还是不写', title, identity, receipt, process])
    await workflow(ctx as never)
    expect(asked[1]).toContain(STYLE_QUESTION)
    expect(asked[2]).toContain(STYLE_QUESTION)
    const positions = JSON.parse(String((boardDb.prepare('select segment_positions_json from publish_post_version').get() as Record<string, unknown>).segment_positions_json)) as { style: string; styleDefaulted: boolean }
    expect(positions.style).toBe('qinglin')
    expect(positions.styleDefaulted).toBe(true)
  })

  it('Q7 无标签：整段进 processText，记 receipt-unparsed', async () => {
    const { database, workLog } = seeded()
    const { board } = seededBoard()
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
      const { ctx } = context(['能', '快讯', title, identity, '没有标签的一段话', process])
      await workflow(ctx as never)
    } finally {
      console.warn = original
    }
    const workRow = database.prepare('select payload_json from mi_work_log').get() as Record<string, unknown>
    expect(JSON.parse(String(workRow.payload_json)).processText).toBe('没有标签的一段话\n\n过程：先判选题，再定身份。')
    expect(warns.join('\n')).toContain('receipt-unparsed')
  })

  it('超长照发不截断：overLength:true', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const longHook = `你手上那点 SOL，${'是现在迁还是等主网上了抗量子再动？'.repeat(12)}`
    const longWriter = ['[[事实]]', fact, '[[观点]]', opinion, '[[预判]]', forecast, '[[钩子]]', longHook].join('\n')
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, delivered } = context([...successAnswers, receipt, process], {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
      if (goal.includes('请解散群聊')) return { ok: true, text: 'DISSOLVE:x', status: 'ok' }
      return { ok: true, text: longWriter, status: 'ok' }
    })
    await workflow(ctx as never)
    const expected = [title, `${fact}\n${identity}`, opinion, forecast, longHook].join('\n\n')
    expect(delivered[0]!.text).toBe(expected)
    const positions = JSON.parse(String((boardDb.prepare('select segment_positions_json from publish_post_version').get() as Record<string, unknown>).segment_positions_json)) as { overLength: boolean }
    expect(positions.overLength).toBe(true)
  })

  it('写库抛错：仍 delivered、日志记 record:absent', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const failing = { ...board, appendVersion: () => { throw new Error('disk full') } }
      const workflow = createPostWorkflow({ workLog, board: failing, now: () => 1_000 })
      const { ctx, delivered } = context([...successAnswers, receipt, process])
      await workflow(ctx as never)
      expect(delivered).toHaveLength(1)
      expect(warns.join('\n')).toContain('"record":"absent"')
    } finally {
      console.warn = original
    }
  })
})

describe('群回执与写手段解析', () => {
  it('GROUP: 只认整行；写在句子里不算', () => {
    expect(parseGroupReply('好的\nGROUP:一帖·abc')).toBe('一帖·abc')
    expect(parseGroupReply('我建好了，群名是 GROUP:一帖·abc')).toBeNull()
  })

  it('四个标记齐全才拆得出来；缺一段就 null', () => {
    expect(parseWriterSegments(writerText)).toEqual({ fact, opinion, forecast, hook })
    expect(parseWriterSegments('[[事实]]\n只有一段')).toBeNull()
  })
})

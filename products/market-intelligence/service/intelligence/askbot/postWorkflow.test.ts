import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { agentRoles, writerRoles } from '../../../contracts/agentRoles'
import { createPublishBoardStore } from '../store/publishBoardStore'
import { createWorkLogStore } from '../store/workLogStore'
import {
  CANDIDATES_QUESTION, GATE_STYLE_QUESTION, compactMaterial, createPostWorkflow, parseGateAndStyle,
  parseReviewVerdict, parseWriterSegments, pickQuestion, reviewQuestion, writerPrompt
} from './postWorkflow'
import { GROUP_NOTICE, groupMemberNames, parseGroupReply } from './publishGroupRequest'

/**
 * 五问结构（2026-12-11 效率口径）：
 * 初判＋版面 → 白鳞 3 个候选 → 巳蛇选观点写卡 → 写手六段 → 审稿＋核数＋回执。
 * 质量底线不看缝：多选一、真派写手（巳蛇不代笔）、审稿核数。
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
const identity = '我这种拿 SOL 的人，只关心 2027 年交不交得出'
const fact = '谷歌那份论文估计 21 秒能找回私钥，机器今天不存在。'
const opinion = '抗量子已经是机构入场券。'
const forecast = '接下来盯 2027 年 3 月 31 日主网交付。'
const hook = '你手上那点 SOL，是现在迁，还是等主网上了抗量子？'
const candidates = [
  '候选1：抗量子是机构入场券｜链上 130 亿美元稳定币迁走｜拿 SOL 的人该先护住长期仓位',
  '候选2：21 秒破私钥只是论文｜没有一台机器｜短线不用动，但要盯 2027 交付',
  '候选3：迁移成本会先落在矿工｜关机价与迁移费一起算｜矿工该先算迁移后还能不能开机'
].join('\n')
const card = '观点：抗量子是机构入场券\n论证：21 秒是公开论文的口径\n顺序：先说事实、再说机构入场'
const writerText = ['[[标题]]', title, '[[身份]]', identity, '[[事实]]', fact, '[[观点]]', opinion, '[[预判]]', forecast, '[[钩子]]', hook].join('\n')
const body = [title, `${fact}\n${identity}`, opinion, forecast, hook].join('\n\n')
const reviewText = [
  '结论：可发',
  '数字：21 秒｜出处：Google 论文 2026-12-09｜时点：12-09',
  '爆点：21 秒破私钥，机器一台都没有',
  '判断：抗量子是机构入场券',
  '依据：CoinDesk 12-09；链上 130 亿美元稳定币',
  '反证：机器不存在，工作组只是测试',
  '失效条件：2027-03-31 主网没上抗量子',
  '身份：拿 SOL 的人，关心 2027 交付'
].join('\n')
const groupName = '一帖·liuyao-post-1'

type OtherReply = { ok: true; text: string; status: 'ok' | 'empty' } | { ok: false; code: string }

function defaultOther(goal: string): OtherReply {
  if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
  if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok', status: 'ok' }
  if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
  if (goal.includes('3 个观点候选')) return { ok: true, text: candidates, status: 'ok' }
  if (goal.includes('[[标题]]')) return { ok: true, text: writerText, status: 'ok' }
  if (goal.includes('请解散群聊')) return { ok: true, text: `DISSOLVE:${groupName}`, status: 'ok' }
  return { ok: false, code: 'timeout' }
}

/** 正常路径的巳蛇三问：初判＋版面、选观点、审稿核数。 */
const successAnswers = ['能：快讯', card, reviewText]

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
      botName: '巳蛇 · 新闻编辑部',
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

const contentCalls = (asked: readonly string[], askedOther: readonly { goal: string }[]): number =>
  asked.length + askedOther.filter((entry) => !isGroupOp(entry.goal)).length

function isGroupOp(goal: string): boolean {
  return goal.includes('请建一个群聊') || goal.includes('群公告设为') || goal.includes('发一条开场') || goal.includes('请解散群聊')
}

describe('五问成稿（初判＋版面 → 候选 → 选观点 → 写手六段 → 审稿回执）', () => {
  it('正常一单：5 次内容调用、真派写手（巳蛇不代笔）、六段拼接、投一次、记录齐', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, asked, askedOther, delivered, reported, logged } = context(successAnswers)
    await workflow(ctx as never)

    // 质量底线：5 次内容调用（3 次问巳蛇 + 2 次给小弟）。
    expect(contentCalls(asked, askedOther)).toBe(5)
    expect(asked[0]).toContain(GATE_STYLE_QUESTION)
    expect(asked[0]).toContain('有没有一个让人想点开的点')
    expect(asked[1]).toContain('候选1：抗量子是机构入场券')
    expect(asked[1]).toContain('观点：一句话')
    expect(asked[2]).toContain('结论：可发')

    // 真派写手：一次、六段提示词、带卡；巳蛇那几问里不许出现写手提示词（出现＝代笔）。
    const writerCalls = askedOther.filter((entry) => entry.goal.includes('[[标题]]'))
    expect(writerCalls).toHaveLength(1)
    expect(writerCalls[0]!.botName).toBe('青鳞 · 快讯')
    expect(writerCalls[0]!.goal).toContain('观点：抗量子是机构入场券')
    for (const question of asked) expect(question).not.toContain('[[事实]]')

    expect(reported).toHaveLength(0)
    expect(delivered).toHaveLength(1)
    expect(delivered[0]!.text).toBe(body)

    const post = boardDb.prepare('select group_name, group_fallback from publish_post').get() as Record<string, unknown>
    expect(post.group_name).toBe(groupName)
    expect(post.group_fallback).toBe(0)
    const version = boardDb.prepare('select title, writer, writer_fallback, judgment from publish_post_version').get() as Record<string, unknown>
    expect(version.title).toBe(title)
    expect(version.writer).toBe('publish-writer-qinglin')
    expect(version.writer_fallback).toBe(0)
    expect(version.judgment).toBe('抗量子是机构入场券')

    const costLog = logged.find((item) => item.event === 'ask-bot-post-cost')
    expect(costLog, '成本日志').toBeDefined()
    expect(costLog!.fields.calls).toBe(5)
    expect(costLog!.fields.estimated).toBe(true)
    expect(costLog!.fields.retries).toBe(0)
    expect(Number(costLog!.fields.inputChars)).toBeGreaterThan(0)

    const steps = new Set(logged.map((item) => item.fields.step))
    for (const step of ['group-create', 'group-notice', 'group-kickoff', '初判+版面', '白鳞候选', '选观点', '写四段', '审稿核数', 'group-dissolve']) {
      expect(steps.has(step), step).toBe(true)
    }

    // 殿上那格：对象＋两行摘要（判断＋已交回），不是空 {}。
    const workRow = database.prepare('select title_params_json, payload_json from mi_work_log').get() as Record<string, unknown>
    const params = JSON.parse(String(workRow.title_params_json)) as { object: string }
    expect(params.object).toBe(`关于〈${title}〉的帖子`)
    const workPayload = JSON.parse(String(workRow.payload_json)) as { summary: string; deliverable: string }
    expect(workPayload.summary).toBe('抗量子是机构入场券\n已交回')
    expect(workPayload.deliverable).toBe(body)
  })

  it('选观点那一问压短：长候选只留编号＋首句，整问 ≤ 400 字（428 字那问 45 秒没回来的修法）', () => {
    // 用一份「真长」的候选：三行、每行 200 字，模拟真机 418 字那一问。
    const long = [1, 2, 3].map((index) => `候选${String(index)}：${'很长的候选正文'.repeat(25)}｜依据：CoinDesk｜moneyAnswer：拿币的人该等`).join('\n')
    const question = pickQuestion(long)
    // 每行截到 90 字＋省略号，整问压在 400 字内；依据/moneyAnswer 这类标签行不再整段贴。
    expect(question.length).toBeLessThanOrEqual(400)
    expect(question.split('\n').filter((line) => /^\d\. /u.test(line))).toHaveLength(3)
    expect(question).not.toContain('moneyAnswer：拿币的人该等')
  })

  it('输入瘦身：第一问带全文，后续只带精简版（≤300 字，只生成一次）', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const longGoal = `${'这是一段很长的素材原文，'.repeat(30)}结尾这句只出现在全文里。`
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, asked, askedOther } = context(successAnswers, { goal: longGoal })
    await workflow(ctx as never)

    // 第一问：全文（含只在结尾出现的那句）。
    expect(asked[0]).toContain('结尾这句只出现在全文里。')
    // 后续各问：不含全文长句，只带精简版。
    const later = [...asked.slice(1), ...askedOther.filter((entry) => !isGroupOp(entry.goal)).map((entry) => entry.goal)]
    for (const question of later) expect(question).not.toContain('结尾这句只出现在全文里。')
    // 问巳蛇的那几问带「精简版」标签；写手那一问把精简版写进提示词里（同一份前缀）。
    for (const question of asked.slice(1)) expect(question).toContain('精简版')
    // 精简版只生成一次：所有后续问带的是同一段（巳蛇那几问是前缀，写手那一问嵌在提示词里）。
    const prefix = compactMaterial({ goal: longGoal, materialTitle: title })
    for (const question of asked.slice(1)) expect(question.startsWith(prefix)).toBe(true)
    for (const entry of askedOther.filter((item) => !isGroupOp(item.goal))) expect(entry.goal).toContain(prefix)
    expect(prefix.length).toBeLessThanOrEqual(300 + title.length + 1)
  })

  it('初判说「不能」：驳回、零投递、不建群、不找小弟', async () => {
    const { database, workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 1_000 })
    const { ctx, delivered, reported, askedOther } = context(['不能：没有经济价值'])
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported).toEqual([{ code: 'draft-rejected', detail: '不能：没有经济价值' }])
    expect(askedOther).toHaveLength(0)
    const row = database.prepare('select status, payload_json from mi_work_log').get() as Record<string, unknown>
    expect(row.status).toBe('refused')
    expect(JSON.parse(String(row.payload_json)).summary).toBe('未交回 · 不能：没有经济价值')
  })

  it('白鳞没交候选：这单不写（零投递、不派写手、记 target-unavailable）', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, delivered, reported, askedOther } = context(successAnswers, {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
      if (goal.includes('群公告设为') || goal.includes('发一条开场')) return { ok: true, text: 'OK', status: 'ok' }
      if (goal.includes('3 个观点候选')) return { ok: false, code: 'timeout' }
      return { ok: true, text: 'DISSOLVE:x', status: 'ok' }
    })
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported.map((entry) => entry.code)).toContain('target-unavailable')
    expect(askedOther.filter((entry) => entry.goal.includes('[[标题]]'))).toHaveLength(0)
  })

  it('写手没回：保底问巳蛇、writer_fallback=1，仍投出', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const answers = ['能：快讯', card, writerText, reviewText]
    const { ctx, delivered, asked } = context(answers, {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
      if (goal.includes('群公告设为') || goal.includes('发一条开场')) return { ok: true, text: 'OK', status: 'ok' }
      if (goal.includes('3 个观点候选')) return { ok: true, text: candidates, status: 'ok' }
      if (goal.includes('[[标题]]')) return { ok: false, code: 'timeout' }
      return { ok: true, text: 'DISSOLVE:x', status: 'ok' }
    })
    await workflow(ctx as never)
    expect(delivered).toHaveLength(1)
    expect(asked.some((question) => question.includes('[[标题]]'))).toBe(true)
    const version = boardDb.prepare('select writer, writer_fallback from publish_post_version').get() as Record<string, unknown>
    expect(version.writer).toBeNull()
    expect(version.writer_fallback).toBe(1)
  })

  it('审稿写「结论：不发」：零投递、驳回（审稿是模型判断，不是代码卡）', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, delivered, reported } = context(['能：快讯', card, '结论：不发：数字对不上\n爆点：x'])
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported.map((entry) => entry.code)).toContain('draft-rejected')
    expect(reported.find((entry) => entry.code === 'draft-rejected')!.detail).toContain('数字对不上')
  })

  it('初判回「能：深度」：派给墨鳞', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, askedOther } = context(['能：深度', card, reviewText])
    await workflow(ctx as never)
    expect(askedOther.filter((entry) => entry.goal.includes('[[标题]]'))[0]!.botName).toBe('墨鳞 · 深度')
  })

  it('初判只回「能」没版面词：按快讯走并记 styleDefaulted', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx } = context(['能', card, reviewText])
    await workflow(ctx as never)
    const positions = JSON.parse(String((boardDb.prepare('select segment_positions_json from publish_post_version').get() as Record<string, unknown>).segment_positions_json)) as { style: string; styleDefaulted: boolean }
    expect(positions.style).toBe('qinglin')
    expect(positions.styleDefaulted).toBe(true)
  })

  it('建群失败：group_fallback=1，帖照发', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, delivered } = context(successAnswers, {}, (goal) => {
      if (goal.includes('请建一个群聊')) return { ok: true, text: '好的，我建了一个群', status: 'ok' }
      return defaultOther(goal)
    })
    await workflow(ctx as never)
    expect(delivered[0]!.text).toBe(body)
    const post = boardDb.prepare('select group_name, group_fallback from publish_post').get() as Record<string, unknown>
    expect(post.group_name).toBeNull()
    expect(post.group_fallback).toBe(1)
  })

  it('公告失败／开场失败：群照建、帖照发，只记 warn', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
      const { ctx, delivered, reported } = context(successAnswers, {}, (goal) => {
        if (goal.includes('请建一个群聊')) return { ok: true, text: `GROUP:${groupName}`, status: 'ok' }
        if (goal.includes('群公告设为') || goal.includes('发一条开场')) return { ok: false, code: 'timeout' }
        return defaultOther(goal)
      })
      await workflow(ctx as never)
      expect(reported).toHaveLength(0)
      expect(delivered[0]!.text).toBe(body)
      expect(warns.join('\n')).toContain('askbot-group-notice-failed')
      expect(warns.join('\n')).toContain('askbot-group-kickoff-failed')
    } finally {
      console.warn = original
    }
  })

  it('重放：不重复建群、不新增行', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const first = context(successAnswers)
    await createPostWorkflow({ workLog, board, now: () => 1_000 })(first.ctx as never)
    const second = context(successAnswers)
    await createPostWorkflow({ workLog, board, now: () => 2_000 })(second.ctx as never)
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 1 })
    for (const table of ['publish_post', 'publish_post_version', 'publish_delivery_attempt']) {
      expect(boardDb.prepare(`select count(*) as c from ${table}`).get(), table).toEqual({ c: 1 })
    }
  })

  it('缺素材标题：对象降级「一条推送的帖子」并记原因', async () => {
    const { database, workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx } = context(successAnswers, { materialTitle: undefined })
    await workflow(ctx as never)
    const row = database.prepare('select title_params_json, payload_json from mi_work_log').get() as Record<string, unknown>
    expect((JSON.parse(String(row.title_params_json)) as { object: string }).object).toBe('一条推送的帖子')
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
      const workflow = createPostWorkflow({ workLog, board, now: () => 1_000, roles })
      const { ctx, askedOther, delivered } = context(successAnswers)
      await workflow(ctx as never)
      expect(delivered[0]!.text).toBe(body)
      expect(askedOther[0]!.goal).not.toContain('白鳞 · 选题')
      expect(warns.join('\n')).toContain('askbot-group-member-unmapped')
    } finally {
      console.warn = original
    }
  })
})

describe('五问结构的解析器', () => {
  it('初判：以「能」开头才算过；版面词取不到按快讯并标默认', () => {
    expect(parseGateAndStyle('能：深度')).toEqual({ allowed: true, style: 'molin', styleDefaulted: false })
    expect(parseGateAndStyle('能')).toEqual({ allowed: true, style: 'qinglin', styleDefaulted: true })
    const rejected = parseGateAndStyle('不能：没有经济价值')
    expect(rejected.allowed).toBe(false)
    expect(rejected.reason).toBe('不能：没有经济价值')
  })

  it('初判问句写明：不直接提到币 ≠ 无传导（地缘／主权债／能源按推演型）', () => {
    expect(GATE_STYLE_QUESTION).toContain('不直接提到币 ≠ 没有传导')
    expect(GATE_STYLE_QUESTION).toContain('事件 → 中间变量 → 币')
    // 版面只有三个词：推演型说的是写法，不是版面——必须回「能：深度」，否则会被默认成快讯。
    expect(GATE_STYLE_QUESTION).toContain('版面选「深度」')
    expect(GATE_STYLE_QUESTION).toContain('不要回「能：推演型」')
  })

  it('写手六段：缺一段就 null；四段标记不再算完整', () => {
    expect(parseWriterSegments(writerText)).toEqual({ title, identity, fact, opinion, forecast, hook })
    expect(parseWriterSegments('[[事实]]\n只有一段')).toBeNull()
    expect(parseWriterSegments(writerText.replace('[[标题]]', '[[题]]'))).toBeNull()
  })

  it('候选与卡：候选原样带给巳蛇挑，卡要求观点／论证／顺序', () => {
    expect(CANDIDATES_QUESTION).toContain('3 个观点候选')
    const question = pickQuestion(candidates)
    expect(question).toContain('候选1：抗量子是机构入场券')
    expect(question).toContain('论证：2–3 条')
    expect(question).toContain('顺序：')
  })

  it('审稿结论：只认「结论：不发」这一种显式否决', () => {
    expect(parseReviewVerdict('结论：可发\n…').deliverable).toBe(true)
    expect(parseReviewVerdict('结论：不发：数字对不上')).toEqual({ deliverable: false, reason: '数字对不上' })
    expect(parseReviewVerdict('（没写结论）').deliverable).toBe(true)
  })

  it('审稿一问里同时要八条判断、核数清单与回执六项', () => {
    const question = reviewQuestion(body)
    expect(question).toContain('结论：可发')
    expect(question).toContain('数字校核清单')
    expect(question).toContain('爆点：／判断：')
  })

  it('精简版：标题＋≤300 字素材，超长截断并标明', () => {
    const compact = compactMaterial({ goal: 'x'.repeat(500), materialTitle: '标题' })
    expect(compact.startsWith('标题\n')).toBe(true)
    expect(compact.length).toBeLessThanOrEqual(300 + 2)
    expect(compact.endsWith('…')).toBe(true)
  })
})

describe('群回执', () => {
  it('GROUP: 只认整行；写在句子里不算', () => {
    expect(parseGroupReply('好的\nGROUP:一帖·abc')).toBe('一帖·abc')
    expect(parseGroupReply('我建好了，群名是 GROUP:一帖·abc')).toBeNull()
  })

  it('建群请求带六位成员与群公告全文', () => {
    const names = groupMemberNames().names
    expect(names).toHaveLength(6)
    expect(GROUP_NOTICE).toContain('本群只为这一单')
  })
})

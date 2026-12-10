import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { createWorkLogStore } from '../store/workLogStore'
import {
  GATE_QUESTION, QUESTION_IDENTITY, QUESTION_PROCESS, QUESTION_RECEIPT, QUESTION_TITLE, STYLE_QUESTION,
  createPostWorkflow, segmentQuestions
} from './postWorkflow'

/** 分段问答：Q0 闸 → Q0.5 版面 → 标题/身份/事实/观点/预判/钩子 → 回执 → 过程；程序拼接、记录。 */
function seeded() {
  const database = new DatabaseSync(':memory:')
  return { database, workLog: createWorkLogStore(database) }
}

function seededBoard() {
  const database = new DatabaseSync(':memory:')
  return { database, board: createPublishBoardStore(database, () => 1_000) }
}

function context(answers: readonly string[], overrides: Record<string, unknown> = {}) {
  const asked: string[] = []
  const delivered: Array<{ text: string; part?: string; source?: { sourceType: string; sourceId: string } }> = []
  const reported: Array<{ code: string; detail?: string }> = []
  let index = 0
  return {
    asked, delivered, reported,
    ctx: {
      requestKey: 'liuyao-post-1',
      botName: '巳蛇 · 审稿发帖',
      goal: '这条对持币的人意味着什么',
      caller: { botId: 'session-1', sessionId: 'session-1', dispatchId: 'dispatch-1' },
      ask: async (text: string) => { asked.push(text); const answer = answers[Math.min(index, answers.length - 1)]; index += 1; return answer },
      deliver: async (text: string, part?: string, source?: { sourceType: string; sourceId: string }) => { delivered.push({ text, part, source }); return { ok: true as const } },
      reportFailure: async (reason: { code: string; detail?: string }) => { reported.push(reason); return { ok: true as const } },
      ...overrides
    }
  }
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
const styleAnswer = '快讯\n热点类消息，用快讯写'
const tenAnswers = ['能', styleAnswer, title, identity, fact, opinion, forecast, hook, receipt, process]
const body = [title, `${fact}\n${identity}`, opinion, forecast, hook].join('\n\n')

describe('分段问答（Q0–Q8）', () => {
  it('十问全给：投一次、正文逐字等于拼接、位置对、回执进 version', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, asked, delivered, reported } = context(tenAnswers)
    await workflow(ctx as never)

    expect(asked).toEqual([
      GATE_QUESTION, STYLE_QUESTION, QUESTION_TITLE, QUESTION_IDENTITY,
      segmentQuestions('qinglin').fact, segmentQuestions('qinglin').opinion,
      segmentQuestions('qinglin').forecast, segmentQuestions('qinglin').hook,
      QUESTION_RECEIPT, QUESTION_PROCESS
    ])
    expect(reported).toHaveLength(0)
    expect(delivered).toHaveLength(1)
    expect(delivered[0]!.text).toBe(body)

    const version = boardDb.prepare('select * from publish_post_version').get() as Record<string, unknown>
    expect(version.body_text).toBe(body)
    expect(version.title).toBe(title)
    expect(version.judgment).toBe('抗量子是机构入场券')
    expect(version.persona_text).toBe('拿 SOL 的人，关心 2027 交付')

    const positions = JSON.parse(String(version.segment_positions_json)) as {
      segments: Array<{ segment: string; start: number; end: number }>
      overLength: boolean
      length: number
      style: string
      styleDefaulted: boolean
    }
    expect(positions.segments.map((item) => item.segment)).toEqual(['title', 'fact', 'opinion', 'forecast', 'hook'])
    expect(positions.overLength).toBe(false)
    expect(positions.style).toBe('qinglin')
    expect(positions.styleDefaulted).toBe(false)
    expect(Number(version.persona_sentence_pos)).toBe(positions.segments[1]!.start + fact.length + 1)
  })

  it('某段空两次：incomplete，零投递、零记录、不再问后面', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, asked, delivered, reported } = context(['能', '快讯', title, identity, '', ''])
    await workflow(ctx as never)

    expect(asked).toHaveLength(6) // 闸、版面、标题、身份、事实、事实重问
    expect(reported).toEqual([{ code: 'incomplete' }])
    expect(delivered).toHaveLength(0)
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 0 })
    expect(boardDb.prepare('select count(*) as c from publish_post').get()).toEqual({ c: 0 })
  })

  it('闸回「不行」：驳回，零投递', async () => {
    const { workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 1_000 })
    const { ctx, delivered, reported } = context(['不行'])
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported).toEqual([{ code: 'draft-rejected', detail: '不行' }])
  })

  it('版面回「深度」：用 molin，Q3–Q6 带深度写法，记录 reason', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, asked } = context(['能', '深度\n政策类，从日期进', title, identity, fact, opinion, forecast, hook, receipt, process])
    await workflow(ctx as never)
    expect(asked[4]).toContain('深度写法')
    const positions = JSON.parse(String((boardDb.prepare('select segment_positions_json from publish_post_version').get() as Record<string, unknown>).segment_positions_json)) as { style: string; styleDefaulted: boolean; styleReason?: string }
    expect(positions.style).toBe('molin')
    expect(positions.styleDefaulted).toBe(false)
    expect(positions.styleReason).toBe('政策类，从日期进')
  })

  it('版面回「随便」两次：默认青鳞，styleDefaulted:true', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, asked } = context(['能', '随便', '还是不写', title, identity, fact, opinion, forecast, hook, receipt, process])
    await workflow(ctx as never)
    expect(asked[1]).toBe(STYLE_QUESTION)
    expect(asked[2]).toBe(STYLE_QUESTION)
    const positions = JSON.parse(String((boardDb.prepare('select segment_positions_json from publish_post_version').get() as Record<string, unknown>).segment_positions_json)) as { style: string; styleDefaulted: boolean }
    expect(positions.style).toBe('qinglin')
    expect(positions.styleDefaulted).toBe(true)
  })

  it('Q7 无标签：整段进 processText，记 receipt-unparsed，version 的判断留空', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
      const { ctx } = context(['能', '快讯', title, identity, fact, opinion, forecast, hook, '没有标签的一段话', process])
      await workflow(ctx as never)
    } finally {
      console.warn = original
    }
    const workRow = database.prepare('select payload_json from mi_work_log').get() as Record<string, unknown>
    expect(JSON.parse(String(workRow.payload_json)).processText).toBe('没有标签的一段话\n\n过程：先判选题，再定身份。')
    expect(warns.join('\n')).toContain('receipt-unparsed')
    const version = boardDb.prepare('select judgment from publish_post_version').get() as Record<string, unknown>
    expect(version.judgment).toBeNull()
  })

  it('超长照发不截断：overLength:true，正文就是拼接结果', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const longHook = `你手上那点 SOL，${'是现在迁还是等主网上了抗量子再动？'.repeat(12)}`
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, delivered } = context(['能', '快讯', title, identity, fact, opinion, forecast, longHook, receipt, process])
    await workflow(ctx as never)
    const expected = [title, `${fact}\n${identity}`, opinion, forecast, longHook].join('\n\n')
    expect(delivered[0]!.text).toBe(expected)
    expect(expected.length).toBeGreaterThan(280)
    const positions = JSON.parse(String((boardDb.prepare('select segment_positions_json from publish_post_version').get() as Record<string, unknown>).segment_positions_json)) as { overLength: boolean; length: number }
    expect(positions.overLength).toBe(true)
    expect(positions.length).toBe(expected.length)
  })

  it('同一 requestKey 重放：不新增任何行', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    await createPostWorkflow({ workLog, board, now: () => 1_000 })(context(tenAnswers).ctx as never)
    const second = context(tenAnswers)
    await createPostWorkflow({ workLog, board, now: () => 2_000 })(second.ctx as never)
    expect(second.delivered).toHaveLength(1)
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 1 })
    for (const table of ['publish_post', 'publish_post_version', 'publish_delivery_attempt']) {
      expect(boardDb.prepare(`select count(*) as c from ${table}`).get(), table).toEqual({ c: 1 })
    }
  })

  it('写库抛错：仍 delivered、日志记 record:absent', async () => {
    const { database, workLog } = seeded()
    const { board } = seededBoard()
    const warns: string[] = []
    const original = console.warn
    console.warn = ((line: string) => { warns.push(line) }) as never
    try {
      const failing = { ...board, appendVersion: () => { throw new Error('disk full') } }
      const workflow = createPostWorkflow({ workLog, board: failing, now: () => 1_000 })
      const { ctx, delivered } = context(tenAnswers)
      await workflow(ctx as never)
      expect(delivered).toHaveLength(1)
      expect(warns.join('\n')).toContain('"record":"absent"')
      expect((database.prepare('select status from mi_work_log').get() as { status: string }).status).toBe('succeeded')
    } finally {
      console.warn = original
    }
  })
})

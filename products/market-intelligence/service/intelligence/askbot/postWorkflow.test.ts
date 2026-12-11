import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { createWorkLogStore } from '../store/workLogStore'
import {
  GATE_QUESTION, QUESTION_IDENTITY, QUESTION_PROCESS, QUESTION_RECEIPT, QUESTION_TITLE, STYLE_QUESTION,
  createPostWorkflow, parseWriterSegments, writerPrompt
} from './postWorkflow'

/** 分段问答：闸 → 版面 → 标题/身份 → 派写手（四段一次）→ 回执 → 过程；程序拼接、记录。 */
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

function context(
  answers: readonly string[],
  overrides: Record<string, unknown> = {},
  other: () => Promise<{ ok: true; text: string; status: 'ok' | 'empty' } | { ok: false; code: string }> =
    async () => ({ ok: true, text: writerText, status: 'ok' })
) {
  const asked: string[] = []
  const askedOther: Array<{ botName: string; goal: string }> = []
  const delivered: Array<{ text: string; part?: string; source?: { sourceType: string; sourceId: string } }> = []
  const reported: Array<{ code: string; detail?: string }> = []
  let index = 0
  return {
    asked, askedOther, delivered, reported,
    ctx: {
      requestKey: 'liuyao-post-1',
      botName: '巳蛇 · 审稿发帖',
      goal: '这条对持币的人意味着什么',
      caller: { botId: 'session-1', sessionId: 'session-1', dispatchId: 'dispatch-1' },
      ask: async (text: string) => { asked.push(text); const answer = answers[Math.min(index, answers.length - 1)]; index += 1; return answer },
      askOther: async (goal: { botName: string; goal: string }) => { askedOther.push(goal); return other() },
      deliver: async (text: string, part?: string, source?: { sourceType: string; sourceId: string }) => { delivered.push({ text, part, source }); return { ok: true as const } },
      reportFailure: async (reason: { code: string; detail?: string }) => { reported.push(reason); return { ok: true as const } },
      ...overrides
    }
  }
}

const successAnswers = ['能', '快讯', title, identity]

describe('分段问答（Q0–Q8）', () => {
  it('派写手成功：一次要四段、拼进正文、writer 有值', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, asked, askedOther, delivered, reported } = context([...successAnswers, receipt, process])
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
    expect(askedOther).toHaveLength(1)
    expect(askedOther[0]!.botName).toBe('青鳞 · 快讯')
    expect(askedOther[0]!.goal).toContain('[[事实]]')
    expect(reported).toHaveLength(0)
    expect(delivered).toHaveLength(1)
    expect(delivered[0]!.text).toBe(body)

    const version = boardDb.prepare('select * from publish_post_version').get() as Record<string, unknown>
    expect(version.body_text).toBe(body)
    expect(version.writer).toBe('publish-writer-qinglin')
    expect(version.writer_fallback).toBe(0)
    expect(version.judgment).toBe('抗量子是机构入场券')
    expect(JSON.parse(String(version.segment_positions_json)).style).toBe('qinglin')
  })

  it('每问一行留痕：Q0/Q0.5/Q1/Q2/Q3-Q6/Q7/Q8 都有 step、chars、outcome、ms', async () => {
    const { workLog } = seeded()
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const { ctx } = context([...successAnswers, receipt, process], {
      // 新端口：带终态的问话 + 工作流自己的日志出口（平台已补，旧假上下文靠兼容层）。
      askWithStatus: async (text: string) => ({ text: text.includes(QUESTION_RECEIPT) ? receipt : text.includes(QUESTION_PROCESS) ? process : ['能', '快讯', title, identity][0] ?? '', status: 'ok' as const }),
      log: (event: string, fields: Record<string, unknown>) => { logs.push({ event, fields }) }
    })
    const workflow = createPostWorkflow({ workLog, now: () => 1_000 })
    await workflow(ctx as never)
    const steps = logs.filter((line) => line.event === 'ask-bot-post-step').map((line) => String(line.fields.step))
    for (const step of ['Q0', 'Q0.5', 'Q1', 'Q2', 'Q3-Q6', 'Q7', 'Q8']) {
      expect(steps, `缺 ${step} 那一行`).toContain(step)
    }
    for (const line of logs.filter((entry) => entry.event === 'ask-bot-post-step')) {
      expect(line.fields.requestKey).toBe('liuyao-post-1')
      expect(String(line.fields.outcome).length).toBeGreaterThan(0)
      expect(Number(line.fields.chars)).toBeGreaterThan(0)
      expect(Number(line.fields.ms)).toBeGreaterThanOrEqual(0)
    }
  })

  it('整单 180 秒上限：到点判 timeout、零投递，不许无限挂着', async () => {
    const { workLog } = seeded()
    let clock = 0
    const { ctx, delivered, reported } = context(['能', '快讯', title, identity, receipt, process], {
      // 每问一次就把钟推过 180 秒：第二问开始就超预算。
      askWithStatus: async (text: string) => { clock += 200_000; return { text: text.includes(QUESTION_TITLE) ? title : '能', status: 'ok' as const } },
      log: () => undefined
    })
    const workflow = createPostWorkflow({ workLog, now: () => clock })
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported.map((entry) => entry.code)).toContain('timeout')
  })

  it('写手超时：保底问巳蛇，writer_fallback=1，仍 delivered', async () => {
    const { workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, asked, delivered } = context([...successAnswers, writerText, receipt, process], {}, async () => ({ ok: false, code: 'timeout' }))
    await workflow(ctx as never)

    expect(delivered[0]!.text).toBe(body)
    // 保底那一问：同一份四段 prompt 回到巳蛇。
    expect(asked.some((question) => question.includes('[[事实]]'))).toBe(true)
    const version = boardDb.prepare('select writer, writer_fallback from publish_post_version').get() as Record<string, unknown>
    expect(version.writer).toBeNull()
    expect(version.writer_fallback).toBe(1)
  })

  it('段数不对：保底，writer_fallback=1', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, delivered } = context([...successAnswers, writerText, receipt, process], {}, async () => ({ ok: true, text: '[[事实]]\n只有一段', status: 'ok' }))
    await workflow(ctx as never)
    expect(delivered[0]!.text).toBe(body)
  })

  it('递归被拒（nested-ask-bot）：保底，整单不失败', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, delivered, reported } = context([...successAnswers, writerText, receipt, process], {}, async () => ({ ok: false, code: 'nested-ask-bot' }))
    await workflow(ctx as never)
    expect(reported).toHaveLength(0)
    expect(delivered[0]!.text).toBe(body)
  })

  it('写手与保底都拿不到四段：incomplete，零投递零记录', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, delivered, reported } = context(['能', '快讯', title, identity, '没有标记的一段'], {}, async () => ({ ok: false, code: 'timeout' }))
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported).toEqual([{ code: 'incomplete' }])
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

  it('标题空两次：incomplete，零投递', async () => {
    const { workLog } = seeded()
    const workflow = createPostWorkflow({ workLog, now: () => 1_000 })
    const { ctx, delivered, reported } = context(['能', '快讯', '', '', identity])
    await workflow(ctx as never)
    expect(delivered).toHaveLength(0)
    expect(reported).toEqual([{ code: 'incomplete' }])
  })

  it('版面回「深度」：派给墨鳞，Q3–Q6 写法在 prompt 里', async () => {
    const { workLog } = seeded()
    const { board } = seededBoard()
    const workflow = createPostWorkflow({ workLog, board, now: () => 1_000 })
    const { ctx, askedOther } = context(['能', '深度\n政策类，从日期进', title, identity, receipt, process])
    await workflow(ctx as never)
    expect(askedOther[0]!.botName).toBe('墨鳞 · 深度')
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
    const { ctx, delivered } = context([...successAnswers, receipt, process], {}, async () => ({ ok: true, text: longWriter, status: 'ok' }))
    await workflow(ctx as never)
    const expected = [title, `${fact}\n${identity}`, opinion, forecast, longHook].join('\n\n')
    expect(delivered[0]!.text).toBe(expected)
    const positions = JSON.parse(String((boardDb.prepare('select segment_positions_json from publish_post_version').get() as Record<string, unknown>).segment_positions_json)) as { overLength: boolean }
    expect(positions.overLength).toBe(true)
  })

  it('同一 requestKey 重放：不新增任何行', async () => {
    const { database, workLog } = seeded()
    const { database: boardDb, board } = seededBoard()
    const answers = [...successAnswers, receipt, process]
    await createPostWorkflow({ workLog, board, now: () => 1_000 })(context(answers).ctx as never)
    const second = context(answers)
    await createPostWorkflow({ workLog, board, now: () => 2_000 })(second.ctx as never)
    expect(second.delivered).toHaveLength(1)
    expect(database.prepare('select count(*) as c from mi_work_log').get()).toEqual({ c: 1 })
    for (const table of ['publish_post', 'publish_post_version', 'publish_delivery_attempt']) {
      expect(boardDb.prepare(`select count(*) as c from ${table}`).get(), table).toEqual({ c: 1 })
    }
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

describe('写手段解析', () => {
  it('四个标记齐全才拆得出来；缺一段就 null', () => {
    expect(parseWriterSegments(writerText)).toEqual({ fact, opinion, forecast, hook })
    expect(parseWriterSegments('[[事实]]\n只有一段')).toBeNull()
    expect(parseWriterSegments(`[[事实]]\n${fact}\n[[观点]]\n${opinion}\n[[预判]]\n${forecast}\n[[钩子]]\n   `)).toBeNull()
  })
})

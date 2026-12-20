import { describe, expect, it, vi } from 'vitest'

import { dialogueFailureDetailCodeOf, runSessionOpenDialogueForRun, type SessionDialogueExecutionInput } from '../analysis-runtime/analysisSessionDialogueExecution'

/**
 * 2026-12-06 20:02 真机：第四问模型写了完整两行动作，成品却是「依据不足，先不动」。
 *
 * 根因在**编排层的两处**（这份用例钉在编排层，才抓得住）：
 * 1. `plan` 这一问本来不带读数，编排却给它一个**空数值白名单**，于是它前文里合法的 +1.90% 被判成
 *    「查不到出处」，整段被当缺口丢掉；没带读数的问必须落回「本次快照全量数值」；
 * 2. 模型把整段写成一个 JSON 字符串（首尾引号 + 转义换行），不还原就会让「建议」吞掉「避免」。
 */
const REAL_Q4 = JSON.stringify(
  '过去 8 小时 BTC 涨 +1.90%、ETH 涨 +0.95%，BTC 更强；接下来 8 小时主要看 16:05 UTC 那批数据公布前后仓位是否继续增加，以及持仓能否继续增加。\n\n建议：分批轻仓试多，等回踩确认后再进入，等到确认后再加，不一次进满。\n\n避免：不追第一根放量，不在数据窗口前满仓，也不因持仓在增加就一次性把仓位加满。'
)

type FactIn = SessionDialogueExecutionInput['facts'][number]
const fact = (metric: string, value: number): FactIn => ({
  metric, value, unit: 'percent', observedAt: '2026-12-06T12:00:00.000Z', asOf: '2026-12-06T12:00:00.000Z',
  subject: 'BTC', sourceLabel: '跨资产', factId: `f-${metric}`, evidenceRefId: `e-${metric}`
})

describe('盘口编排：第四问的动作不许被拼错的数值白名单丢掉', () => {
  it('rejects the real 20:02 answer because it came as a JSON string, and still publishes the rest', async () => {
    const answers: Record<string, string> = {
      previous: '过去 8 小时 BTC 涨 1.90%、ETH 涨 0.95%。',
      judgement: '杠杆在加仓。',
      expectation: '偏震荡。',
      plan: REAL_Q4,
      chip: '方向：震荡｜置信度：中'
    }
    const result = await runSessionOpenDialogueForRun({
      runId: 'mi-ar-real-q4',
      asOf: '2026-12-06T12:00:00.000Z',
      facts: [fact('price-return-8h', 1.8978834663647026), fact('price-return-8h', 0.9505703422053147)],
      evidenceRefs: [],
      language: 'zh-CN',
      signal: undefined,
      now: () => '2026-12-06T12:00:00.000Z',
      invokeText: vi.fn(async ({ messages }: { messages: readonly { content: string }[] }) => {
        const asked = messages.map((message) => message.content).join('\n')
        const id = asked.includes('过去 8 小时这一盘') ? 'previous'
          : asked.includes('是什么在主导') ? 'judgement'
            : asked.includes('后面 8 小时可能') ? 'expectation'
              : asked.includes('该怎么做') ? 'plan' : 'chip'
        // 这一问的答案也要按「只引用本问读数」核：previous 的数字必须来自 8 小时那条。
        return { ok: true as const, text: answers[id] ?? '' }
      })
    })
    expect(result.kind).toBe('ok')
    if (result.kind !== 'ok') return
    // 用户 2026-12-09：写成 JSON 字面量就是形状不对——落缺口，不替它剥引号。动作两行不再被抠出来。
    expect(result.answers.plan).not.toContain('建议：')
    expect(result.sessionPlan.suggested).not.toContain('分批轻仓试多')
    expect(result.sessionPlan.avoid).not.toContain('不追第一根放量')
  })
})

/**
 * 2026-12-07 真机：子鼠/寅虎/未羊/戌狗四档没登记成 DSH 作者，回落到产品侧作者——那个作者
 * 只有 `invoke`、没有 `invokeText`，于是这一档报 `dialogue-previous:text-invoker-missing`。
 *
 * 这里钉住的是**那一层的判据**：没有纯文本调用面时，骨架那一问必须具名失败，不许假装答出来
 * （假装成功的样子是「出一版没内容的分析」，比失败更难查）。
 */
describe('没有纯文本调用面时', () => {
  it('fails the skeleton question with a named reason instead of pretending to answer', async () => {
    const result = await runSessionOpenDialogueForRun({
      runId: 'mi-ar-no-invoker',
      asOf: '2026-12-07T00:00:00.000Z',
      facts: [fact('price-return-8h', 1.9)],
      evidenceRefs: [],
      language: 'zh-CN',
      signal: undefined,
      now: () => '2026-12-07T00:00:00.000Z'
    })
    expect(result).toEqual({ kind: 'failed', questionId: 'previous', reason: 'text-invoker-missing' })
  })
})

describe('每一问的 io 行：失败必须带真实码，不许停在 inflight', () => {
  /**
   * 用户 2026-12-08 05:2x：消息根本没进 bot，io 停在 `inflight`、运行永远 running。
   * 端口层已改成「发送到点必收尾」，这一层钉的是：收尾时**把 DSH 的真实码写进 io**，
   * 而不是糊成 `dialogue:provider-error`——否则事后还是查不出是没发出去、还是发出去了没人答。
   */
  it('completes the io row as transport-error with the DSH code, never leaving it inflight', async () => {
    const rows: Array<{ id: string; completed?: Record<string, unknown> }> = []
    await runSessionOpenDialogueForRun({
      runId: 'mi-ar-cold-start',
      asOf: '2026-12-08T05:26:27.000Z',
      facts: [fact('price-return-8h', 1.2)],
      evidenceRefs: [],
      language: 'zh-CN',
      signal: undefined,
      now: () => '2026-12-08T05:26:27.000Z',
      io: {
        begin: () => { const row = { id: `io-${rows.length + 1}` }; rows.push(row); return row },
        complete: (input: { id: string } & Record<string, unknown>) => {
          const row = rows.find((entry) => entry.id === input.id)
          if (row !== undefined) row.completed = input
        }
      } as never,
      invokeText: vi.fn(async () => ({ ok: false as const, errorCode: 'provider-error', detailCode: 'dsh-send-timeout' }))
    } as never)

    expect(rows.length).toBeGreaterThan(0)
    expect(rows[0]?.completed).toMatchObject({ outputStatus: 'transport-error', failureDetailCode: 'dialogue:dsh-send-timeout' })
  })
})

describe('失败也要署名，并说清哪个数没核到', () => {
  /**
   * 用户 2026-12-08 07:3x：失败行看不出是谁写的。运行 `mi-ar-6fff…` 的 `author_bot_id` 是空的，
   * 因为作者只在**成功**分支带出去。失败发生在校验之后，作者其实已经拿到了。
   * 同一个地方还要交出「命中的那个数」，否则失败码只能说「数字没出处」，说不出是哪个。
   */
  it('publishes the passage, keeps the author, and only records the untraced number', async () => {
    /** 2026-12-09 新原则：读内容去决定「用不用」是缺陷。核不到出处的数字只进内部记录，正文照发。 */
    const logged: string[] = []
    const result = await runSessionOpenDialogueForRun({
      runId: 'mi-ar-author',
      asOf: '2026-12-08T07:02:57.000Z',
      // 第 1 问读的是 8 小时那条（问句「过去 8 小时这一盘是怎么走的」），快照里只有 +1.20%，
      // 模型却写 3.7%：必然判 number-not-traced。给 24h 会让第 1 问直接进缺口、根本问不到模型。
      facts: [fact('price-return-8h', 1.2)],
      evidenceRefs: [],
      language: 'zh-CN',
      signal: undefined,
      now: () => '2026-12-08T07:02:57.000Z',
      // 作者信息由调用方带进来（DSH 那条路是 bot 的 session id）。
      model: { providerId: 'dsh', modelId: 'session-dog-1' },
      log: (line: string) => logged.push(line),
      /**
       * 不再靠题面措辞路由（题面一改，`includes` 就静默失配，这条会变成「没答→缺口」的假绿）。
       * 这里让每一问都写同一个**快照里没有的数**：要证明的是三件事——不判失败、正文原样保留、
       * 只把未核到的数记进内部记录；至于它出现在哪一问，与这三件事无关。
       */
      invokeText: vi.fn(async () => ({ ok: true as const, text: '过去 8 小时涨了 3.7%。', modelId: 'session-dog-1' }))
    } as never)

    // 照发：不判失败、不丢段、不换兜底句——模型写的那句原样在里面。
    expect(result).toMatchObject({ kind: 'ok' })
    expect(result.kind === 'ok' ? result.narrative.previous : '').toContain('3.7')
    // 署名照旧带出去（成功分支也要带）。
    expect(result).toMatchObject({ authorBotId: 'session-dog-1' })
    // 核不到出处的那个数只进内部记录，读者面不加标注。
    expect(logged.join('\n')).toContain('3.7')
  })
})

describe('失败明细码的写法', () => {
  it('writes dialogue-<question>:<reason>[:<hit value>] and keeps the value short', () => {
    expect(dialogueFailureDetailCodeOf({ questionId: 'judgement', reason: 'number-not-traced', detailValue: '3.7%' }))
      .toBe('dialogue-judgement:number-not-traced:3.7%')
    // 值里不带空白、最多 40 字符：不把整段正文抄进码里。
    const long = dialogueFailureDetailCodeOf({ questionId: 'plan', reason: 'number-not-traced', detailValue: ` 建议  分批 ${'x'.repeat(80)} ` })
    expect(long.startsWith('dialogue-plan:number-not-traced:建议 分批 x')).toBe(true)
    expect(long.length).toBe('dialogue-plan:number-not-traced:'.length + 40)
    // 没有值就不许多一个冒号。
    expect(dialogueFailureDetailCodeOf({ questionId: 'previous', reason: 'timeout' })).toBe('dialogue-previous:timeout')
  })
})

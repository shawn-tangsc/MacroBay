import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it, vi } from 'vitest'

import { buildCalendarInterpretationEnvelope } from './calendarEventInterpretationEnvelope'
import { createCalendarInterpretationGenerator } from './calendarEventInterpretationGenerator'
import { createMacroCalendarInterpretationService } from '../macroCalendarEventInterpretationService'
import { calendarInterpretationTier } from './calendarEventInterpretationPolicy'
import { migrateMacroCalendarSchema } from '@capabilities/event-watch'

/**
 * **「该自动出解读」的判据只有一处，且覆盖 high ∪ 一级/二级**（用户 2026-12-14：
 * 「出了 high，一级二级也都要」）。
 *
 * 之前两套档各判一套：补生成作业里是 `importance !== 'high'` 直接跳过，服务侧门控只看
 * `importance_grade`。PPI 年率就是这样的半条路——`importance_grade=medium`、`tierOfMetricKey=2`，
 * 两处都不放行，永远不会有稿。
 *
 * 三条判据：① 一级/二级真的能出稿（不是只进候选）；② 三级/未分级/表外辖区照旧不花调用；
 * ③ 两个消费者都不许再自己写 `=== 'high'`——那正是两套判据分家的入口。
 */
const now = '2026-12-14T00:00:00.000Z'

const facts = {
  eventKey: 'uuid-ppi', title: '美国 PPI 年率', country: 'US', importance: 'medium' as const,
  periodKey: '2026-11', scheduledDate: '2026-12-15', actual: '2.8%', previous: '2.6%', consensus: '2.7%',
  source: '[secret]'
}

/** 真生成器 + 假模型：证明的是「门控放不放行」，不是模型怎么写。 */
function generateWith(input: Readonly<{ importance: 'high' | 'medium' | 'low' | undefined; metricKey?: string }>) {
  const database = new DatabaseSync(':memory:')
  migrateMacroCalendarSchema(database as never, (sql) => database.exec(sql))
  const invoke = vi.fn(async () => ({
    ok: true as const,
    output: { text: '生产者价格同比 2.8%，高于前值 2.6%，与预期 2.7% 接近。下一步看核心 PPI 是否同步。' },
    providerId: 'p', modelId: 'm', trace: { taskId: 't', providerId: 'p', modelId: 'm', durationMs: 1 }
  }))
  const generator = createCalendarInterpretationGenerator({ database, now: () => now, invoke: invoke as never })
  return generator.generate({
    eventKey: facts.eventKey, family: 'PPI', importance: input.importance,
    ...(input.metricKey === undefined ? {} : { metricKey: input.metricKey }),
    locale: 'zh-CN', values: { actual: '2.8%', consensus: '2.7%', previous: '2.6%' },
    buildEnvelope: () => buildCalendarInterpretationEnvelope({ event: facts, history: [] }),
    trigger: 'auto'
  }).then((result) => { database.close(); return { result, invoke } })
}

describe('一级/二级也自动出稿（判据只在 policy 一处）', () => {
  it('PPI 年率：medium + 二级 → 真跑模型、出稿', async () => {
    // 真库事实：importance_grade=medium、tierOfMetricKey=2。红证：判据只认 high → 这条返回 not-applicable。
    expect(calendarInterpretationTier({ importance: 'medium', metricKey: 'US.PPI.NSA.YOY' })).toBe('auto')
    const { result, invoke } = await generateWith({ importance: 'medium', metricKey: 'US.PPI.NSA.YOY' })
    expect(result.state, '一级/二级必须真跑，不许停在 not-applicable').toBe('ready')
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('PPI 月率与年率同档：都自动（同一场发布不许一条自动、一条点开才生成）', async () => {
    // 用户 2026-12-14：分级表里原来只有年率，月率落在未分级 → 同场两条不同待遇。
    for (const metricKey of ['US.PPI.NSA.YOY', 'US.PPI.SA.MOM']) {
      expect(calendarInterpretationTier({ importance: 'medium', metricKey }), metricKey).toBe('auto')
      const { result, invoke } = await generateWith({ importance: 'medium', metricKey })
      expect(result.state, metricKey).toBe('ready')
      expect(invoke).toHaveBeenCalledTimes(1)
    }
  })

  it('high 不受影响：仍是 auto，哪怕指标没有分级', async () => {
    const { result } = await generateWith({ importance: 'high', metricKey: 'US.SOMETHING.UNTIERED' })
    expect(result.state).toBe('ready')
  })

  it('未分级 / 低档：never，一次调用都不许发', async () => {
    for (const input of [
      { importance: undefined, metricKey: 'CA.CONSUMER_PRICE.NONE.YOY' },
      { importance: 'low' as const, metricKey: 'US.SOMETHING.UNTIERED' }
    ]) {
      const { result, invoke } = await generateWith(input)
      expect(result.state, `${input.importance}/${input.metricKey}`).toBe('not-applicable')
      expect(invoke, 'never 档一次调用都不许发').not.toHaveBeenCalled()
    }
  })

  it('表外辖区（加拿大）的中档仍是 on-open：读者点开能生成，但**不会自动**（旧行为不改坏）', async () => {
    // on-open 与 auto 的区别在**谁发起**（作业只挑 auto、读者点开走 request），不在生成器里。
    expect(calendarInterpretationTier({ importance: 'medium', metricKey: 'CA.CONSUMER_PRICE.NONE.YOY' }))
      .toBe('on-open')
    const { result } = await generateWith({ importance: 'medium', metricKey: 'CA.CONSUMER_PRICE.NONE.YOY' })
    expect(result.state, '读者主动要的稿照样能出').toBe('ready')
  })
})

/**
 * **推送给读者的名字是人话，不是指标码**（2026-12-15 真机：推送首行是
 * `US.JOBLESS_CLAIMS_CONTINUING.SA.COUNT`）。名字走 `nameForMetricKey`（日历页取名同一处），
 * 老修订行的短名（`cpi`）仍先查注册名表；都查不到才退回码本身。
 */
describe('解读的事件名：走名字表，不把指标码念给读者', () => {
  it('标准表事件（码）→ 名字表；拿不到名字才退回码', async () => {
    const cases: Array<[string, string]> = [
      ['US.JOBLESS_CLAIMS_CONTINUING.SA.COUNT', '续请失业金'],
      ['US.EXISTING_HOME_SALES.SA.MOM', '成屋销售 月率'],
      ['US.TRADE_BALANCE.NONE.DIFF', '贸易帐']
    ]
    for (const [metricKey, expected] of cases) {
      const database = new DatabaseSync(':memory:')
      migrateMacroCalendarSchema(database as never, (sql) => database.exec(sql))
      const onReady = vi.fn()
      const generator = createCalendarInterpretationGenerator({
        database, now: () => now,
        invoke: (async () => ({ ok: true as const,
          output: { text: '读数与预期、前值的对比已在正文里写清，下一步看同一指标的下一期。' },
          providerId: 'p', modelId: 'm', trace: { taskId: 't', providerId: 'p', modelId: 'm', durationMs: 1 } })) as never
      })
      const service = createMacroCalendarInterpretationService({
        repository: { getEffectiveEventAsOf: () => undefined, listEffectiveMonthAsOf: () => [] } as never,
        database, now: () => now, generator, onReady,
        readFacts: () => ({ actual: '2.9%', consensus: '2.8%', previous: '2.7%', metricKey,
          periodKey: '2026-M11', country: 'US', importance: 'high', scheduledDate: '2026-12-10' })
      })
      const view = await service.request({ eventKey: `uuid-${metricKey}`, locale: 'zh-CN' })
      expect(view.state, metricKey).toBe('ready')
      expect((onReady.mock.calls[0]![0] as { title: string }).title, metricKey).toBe(expected)
      database.close()
    }
  })
})

describe('两个消费者不许各判一套', () => {
  /** 判据一旦被抄回调用点，这条就红——「两处各判一套」是这次要修的病根。 */
  it('补生成作业与服务侧都调 calendarInterpretationTier，且不自己写 importance 判档', () => {
    const root = join(__dirname, '..')
    const files = [
      join(__dirname, 'calendarEventInterpretationBackfillJob.ts'),
      join(root, 'macroCalendarEventInterpretationService.ts')
    ]
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      expect(source, `${file} 没有用共享判据`).toContain('calendarInterpretationTier(')
      // 允许注释里提 `importance === 'high'`（说明历史），但不许出现在代码条件里。
      const codeLines = source.split('\n').filter((line) => !line.trim().startsWith('*') && !line.trim().startsWith('//'))
      expect(codeLines.join('\n'), `${file} 里又写了一份「只认 high」`)
        .not.toMatch(/importance\s*(!==|===)\s*'high'/u)
    }
  })
})

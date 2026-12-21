import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { ANALYSIS_DIRECTION_TERMS } from '@capabilities/briefing/browser'
import { sessionOpenQuestionSet } from '@capabilities/market-open'
import { calendarEventQuestionSet } from '@capabilities/event-watch/browser'
import type { SessionOpenQuestionId } from '@capabilities/shared-contracts'
import { runSessionDialogue } from '@platform/ai/analysis-run/run/sessionDialogueRun'
import { calendarEventSlicesOf, profileSlicesOf, renderSessionSliceLines } from '@platform/ai/analysis-run/prompt/sessionDialogueSlices'
import { CALENDAR_QUESTION_FAMILIES, calendarEventProfile } from '../catalogs/agentRoleCatalog'

type SessionDialogueDeps = Omit<Parameters<typeof runSessionDialogue>[0], 'questions' | 'directionTerms'>
  & Partial<Pick<Parameters<typeof runSessionDialogue>[0], 'questions' | 'directionTerms'>>
const runSessionOpenDialogue = (deps: SessionDialogueDeps): ReturnType<typeof runSessionDialogue> =>
  runSessionDialogue({
    ...deps,
    questions: deps.questions ?? sessionOpenQuestionSet,
    directionTerms: deps.directionTerms ?? ANALYSIS_DIRECTION_TERMS
  })

/**
 * 用**本机真实库导出的那一档快照**证明 Q2「关键变量」不是空的——词表说过「键都在」，那不算证据。
 *
 * 夹具（`fixtures/calendar-release-snapshot-2026-12-01.json`）的来历写在它自己的 `meta` 里：2026-12-01
 * ISM 制造业 15:00Z 发布之后，18:23:34Z 冻结的那一档分析快照，`facts` 原样导出、一个数没改。
 *
 * 这一组只走**已提交**的那条路：`calendarEventSlicesOf`（辰龙七问的读数切片）→ `renderSessionSliceLines`
 * （读数行）→ `runSessionOpenDialogue`（七问）。断言到 prompt 一级：4.93% 这行真的进了关键变量那一问。
 * 工作区里另有一条按档位配置切读数的路径（`analysisSessionProfiles.ts`）尚未进 HEAD，这里不依赖它。
 */
type FixtureFact = Readonly<{ metric: string; value: unknown; unit: string | null; observedAt: string | null }>

const here = dirname(fileURLToPath(import.meta.url))
const fixture = JSON.parse(readFileSync(join(here, 'fixtures', 'calendar-release-snapshot-2026-12-01.json'), 'utf8')) as Readonly<{
  meta: Readonly<{
    release: Readonly<{ metricKey: string; scheduledAt: string; actual: string; consensus: string }>
    snapshot: Readonly<{ id: string; asOf: string; profileId: string }>
  }>
  facts: readonly FixtureFact[]
}>

const AS_OF = fixture.meta.snapshot.asOf

/** 切片 + 读数行：读数原样渲染成一行人话，与运行那条路用的是同一个渲染器。 */
function slicesOf(facts: readonly FixtureFact[]) {
  return calendarEventSlicesOf({ facts: facts as never, asOf: AS_OF, families: CALENDAR_QUESTION_FAMILIES }).map(slice => ({
    ...slice,
    lines: renderSessionSliceLines({
      facts: slice.facts as never,
      factHandleById: new Map<string, string>(),
      evidenceHandleById: new Map<string, string>(),
      metricName: (metric) => metric,
      clock: (iso) => iso.slice(11, 16)
    })
  }))
}

/** 一次真实的七问：记下每一问的 prompt 与调用顺序，回答里一个数字都不放（免得撞出处校验）。 */
async function runSevenQuestions(facts: readonly FixtureFact[], options: Readonly<{ language?: 'zh-CN' | 'en-US' }> = {}) {
  const prompts = new Map<SessionOpenQuestionId, string>()
  const asked: SessionOpenQuestionId[] = []
  const gaps: { questionId: SessionOpenQuestionId; reason: string; detail?: string }[] = []
  const answers: { questionId: SessionOpenQuestionId; text: string; gapReason?: string }[] = []
  const deps: SessionDialogueDeps = {
    invoke: async ({ questionId, messages }) => {
      asked.push(questionId as SessionOpenQuestionId)
      prompts.set(questionId as SessionOpenQuestionId, messages.map(message => message.content).join('\n'))
      return { ok: true, text: '按这一问的读数给结论，动作照旧不加仓。' }
    },
    questions: calendarEventQuestionSet,
    slices: slicesOf(facts),
    language: options.language ?? 'zh-CN',
    snapshotNumbers: [],
    now: () => Date.parse(AS_OF),
    onGap: (gap) => { gaps.push({ ...gap, questionId: gap.questionId as SessionOpenQuestionId }) },
    onAnswered: (answer) => { answers.push({ ...answer, questionId: answer.questionId as SessionOpenQuestionId }) }
  }
  const result = await runSessionOpenDialogue(deps)
  return { prompts, asked, gaps, answers, result }
}

describe('真实发布快照：Q2 关键变量非空', () => {
  it('夹具本身就是真实发布之后冻结的那一档', () => {
    expect(fixture.meta.release.metricKey).toBe('US.ISM_MANUFACTURING.SA.LEVEL')
    expect(fixture.meta.snapshot.asOf).toBe('2026-12-01T18:23:34.000Z')
    // 发布在前、快照在后，同一美国交易日。
    expect(Date.parse(fixture.meta.snapshot.asOf)).toBeGreaterThan(Date.parse(fixture.meta.release.scheduledAt))
    expect(fixture.facts.length).toBeGreaterThan(100)
  })

  it('关键变量这一问切到真实读数，且到得了模型手里', async () => {
    const variables = slicesOf(fixture.facts).find(slice => slice.id === 'variables')!
    expect(variables.facts.length).toBeGreaterThan(0)
    // 命中的必须是真实键：利率族（10 年期、2 年期、利差、实际利率）。
    const metrics = variables.facts.map(fact => fact.metric as string)
    expect(metrics).toContain('us-10y-yield')
    expect(metrics).toContain('us-2y-yield')
    expect(metrics.some(metric => metric.startsWith('us-'))).toBe(true)
    // 政策路径那一族在同一档快照里也真实存在——它归 Q4（定价），不归 Q2。
    const pricing = slicesOf(fixture.facts).find(slice => slice.id === 'pricing')!
    expect(pricing.facts.map(fact => fact.metric as string).some(metric => metric.startsWith('policy-'))).toBe(true)
    // 数值原样来自库里的那一档：10 年期 4.93%，观测日 2026-11-30。
    expect(variables.facts).toContainEqual(expect.objectContaining({
      metric: 'us-10y-yield', value: 4.93, unit: 'percent', observedAt: '2026-11-30T00:00:00.000Z'
    }))
    // 读数据行也只出真实读数。
    expect(variables.lines.join('\n')).toContain('4.93%')

    const { prompts, answers, gaps } = await runSevenQuestions(fixture.facts)
    const prompt = prompts.get('variables')!
    expect(prompt).toContain('us-10y-yield')
    expect(prompt).toContain('4.93')
    // 这一问有读数：不是缺口，也真的调了模型。
    expect(answers.find(answer => answer.questionId === 'variables')?.gapReason).toBeUndefined()
    expect(gaps.map(gap => gap.questionId)).not.toContain('variables')
  })

  it('反向：把关键变量那一族摘掉，这一问落具名缺口，不空手问模型', async () => {
    // 摘的是**这一族真正的那些键**：从切片自己切出来的读数里取，不在用例里再抄一份白名单。
    const variables = slicesOf(fixture.facts).find(slice => slice.id === 'variables')!
    const familyMetrics = new Set(variables.facts.map(fact => fact.metric as string))
    expect(familyMetrics.size).toBeGreaterThan(3)
    const withoutVariables = fixture.facts.filter(fact => !familyMetrics.has(fact.metric))
    expect(withoutVariables.length).toBeLessThan(fixture.facts.length)

    const slices = calendarEventSlicesOf({ facts: withoutVariables as never, asOf: AS_OF, families: CALENDAR_QUESTION_FAMILIES })
    const emptyVariables = slices.find(slice => slice.id === 'variables')!
    expect(emptyVariables.facts).toEqual([])
    expect(emptyVariables.family?.zh).toBe('利率、美元与黄金的读数')

    const asked: SessionOpenQuestionId[] = []
    const answers: { questionId: SessionOpenQuestionId; text: string; gapReason?: string }[] = []
    const result = await runSessionOpenDialogue({
      invoke: async ({ questionId }) => { asked.push(questionId as SessionOpenQuestionId); return { ok: true, text: '照旧不加仓。' } },
      questions: calendarEventQuestionSet,
      slices,
      language: 'zh-CN',
      snapshotNumbers: [],
      now: () => Date.parse(AS_OF),
      onAnswered: (answer) => { answers.push({ ...answer, questionId: answer.questionId as SessionOpenQuestionId }) }
    })
    const answer = answers.find(candidate => candidate.questionId === 'variables')
    // 具名缺口：说清缺的是哪一族，而不是留一个空段。
    expect(answer?.gapReason).toBe('slice-empty')
    expect(answer?.text).toContain('利率、美元与黄金的读数')
    expect(answer?.text).toContain('这次没读到')
    // 空手问模型只会得到一个编出来的数：这一问一次都不许调。
    expect(asked).not.toContain('variables')
    expect(result.kind).toBe('ok')
    // 别的问照常跑：缺的是这一族，不是整条挂了。
    expect(asked.length).toBeGreaterThan(0)
  })
})

/**
 * 同一份真实夹具，走**按档位配置切读数**那条路（2026-12-06 23:0x 的重构）。
 * 旧路上的绿不算：档位配置漏了族名，空切片就会静默退回「空手问模型」。
 */
const profileSlicesAsRun = (facts: readonly FixtureFact[]) =>
  profileSlicesOf({ profile: calendarEventProfile, facts: facts as never, asOf: AS_OF }).map(slice => ({
    ...slice,
    lines: renderSessionSliceLines({
      facts: slice.facts as never,
      factHandleById: new Map<string, string>(),
      evidenceHandleById: new Map<string, string>(),
      metricName: (metric) => metric,
      clock: (iso) => iso.slice(11, 16)
    })
  }))

async function runProfileQuestions(facts: readonly FixtureFact[]) {
  const prompts = new Map<SessionOpenQuestionId, string>()
  const asked: SessionOpenQuestionId[] = []
  const answers: { questionId: SessionOpenQuestionId; text: string; gapReason?: string }[] = []
  const result = await runSessionOpenDialogue({
    invoke: async ({ questionId, messages }) => {
      asked.push(questionId as SessionOpenQuestionId)
      prompts.set(questionId as SessionOpenQuestionId, messages.map(message => message.content).join('\n'))
      return { ok: true, text: '按这一问的读数给结论，动作照旧不加仓。' }
    },
    questions: { id: 'calendar-event', questions: calendarEventProfile.questions },
    fatalIds: calendarEventProfile.questions.filter(question => question.fatal).map(question => question.id),
    slices: profileSlicesAsRun(facts),
    language: 'zh-CN',
    snapshotNumbers: [],
    now: () => Date.parse(AS_OF),
    onAnswered: (answer) => { answers.push({ ...answer, questionId: answer.questionId as SessionOpenQuestionId }) }
  })
  return { prompts, asked, answers, result }
}

describe('档位配置那条路：族名透传后，空切片仍写具名缺口', () => {
  it('关键变量在档位配置这条路里也真的进到 prompt', async () => {
    const { prompts, answers } = await runProfileQuestions(fixture.facts)
    const prompt = prompts.get('variables')!
    expect(prompt).toContain('us-10y-yield')
    expect(prompt).toContain('4.93')
    expect(answers.find(answer => answer.questionId === 'variables')?.gapReason).toBeUndefined()
  })

  it('把关键变量那一族摘掉：具名缺口，且模型调用比完整夹具少一次', async () => {
    const sliced = profileSlicesOf({ profile: calendarEventProfile, facts: fixture.facts as never, asOf: AS_OF })
    const familyMetrics = new Set(sliced.find(slice => slice.id === 'variables')!.facts.map(fact => fact.metric as string))
    expect(familyMetrics.size).toBeGreaterThan(3)
    const withoutVariables = fixture.facts.filter(fact => !familyMetrics.has(fact.metric))

    const full = await runProfileQuestions(fixture.facts)
    const partial = await runProfileQuestions(withoutVariables)
    expect(partial.asked).not.toContain('variables')
    expect(partial.asked.length).toBe(full.asked.length - 1)
    const gap = partial.answers.find(answer => answer.questionId === 'variables')
    expect(gap?.gapReason).toBe('slice-empty')
    expect(gap?.text).toContain('利率、美元与黄金的读数')
    expect(gap?.text).toContain('这次没读到')
  })
})

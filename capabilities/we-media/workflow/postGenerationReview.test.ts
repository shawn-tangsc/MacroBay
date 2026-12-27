import { describe, expect, it } from 'vitest'

import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

import {
  FINAL_REVIEW_MAX_REDO_ROUNDS, finalReadyOf, finalReviewRedoCountOf,
  finalReviewRedoPendingOf, finalReviewRedoTargetOf
} from './postGenerationReview'

const BODY = '【正文】\n' + '正'.repeat(220)
const TITLE_STEP = '【标题】算力新高不是利好，是成本线在抬'

const stepOf = (index: number, name: string, data: string, at = '2026-12-25T00:01:00.000Z', fields?: Record<string, unknown>) => ({
  at, actor: index === 6 || index === 7 ? '墨鳞 · 观点评论' : '巳蛇 · 新闻编辑部', name, data, ms: 1, index,
  ...(fields === undefined ? {} : { fields })
})

const runOf = (steps: Array<ReturnType<typeof stepOf>>): GroupTaskRun => ({
  workKey: 'postgen:test@t',
  workflow: { workKeyPrefix: 'postgen', name: 'test', members: [], goal: '' },
  roomId: 'room-1', roomName: 'test', steps, ok: true, detail: '通过', seconds: 10,
  nudges: 0, redos: 0, redoSteps: [], stuckAt: null
}) as unknown as GroupTaskRun

const readyRun = (overrides?: Readonly<{
  body?: string
  title?: string
  finalReview?: string
  bodyAt?: string
  finalAt?: string
  omitFinal?: boolean
}>): GroupTaskRun => {
  const steps = [
    stepOf(6, '正文', `${overrides?.title ?? TITLE_STEP}\n${overrides?.body ?? BODY}`, overrides?.bodyAt ?? '2026-12-25T00:01:00.000Z'),
    ...(overrides?.omitFinal === true ? [] : [stepOf(7, '终审', overrides?.finalReview ?? '结论：过\n理由：对错齐', overrides?.finalAt ?? '2026-12-25T00:03:00.000Z')])
  ]
  return runOf(steps)
}

const legacyNineRun = (finalReview: string, redoSteps: readonly number[]): GroupTaskRun => ({
  ...runOf([
    stepOf(6, '正文', BODY, '2026-12-25T00:01:00.000Z'),
    stepOf(7, '标题', TITLE_STEP, '2026-12-25T00:02:00.000Z'),
    stepOf(8, '终审', finalReview, '2026-12-25T00:03:00.000Z')
  ]),
  redoSteps
})

describe('§9.32 finalReadyOf：终审通过的成稿才算 ready', () => {
  it('正文≥200 + 有效成品标题（同正文棒）+ 终审过且不早于正文步 → true', () => {
    expect(finalReadyOf(readyRun())).toBe(true)
  })

  it('标题棒只交交接/计划话 → false（即使终审写结论：过）', () => {
    expect(finalReadyOf(readyRun({
      title: '收到，这一棒交【标题】：我会先按正文拟出三个候选，核对每个候选的汉字数，再选出最终两条标题。'
    }))).toBe(false)
  })

  it('终审未交 / 未写清 / 不过 / 不发 / 早于正文步 → false', () => {
    expect(finalReadyOf(readyRun({ omitFinal: true }))).toBe(false)
    expect(finalReadyOf(readyRun({ finalReview: '结论：' }))).toBe(false)
    expect(finalReadyOf(readyRun({ finalReview: '结论：不过：改标题' }))).toBe(false)
    expect(finalReadyOf(readyRun({ finalReview: '结论：不发' }))).toBe(false)
    expect(finalReadyOf(readyRun({ bodyAt: '2026-12-25T00:04:00.000Z' }))).toBe(false)
  })

  it('标题等于正文首句 → 不算合法成稿标题', () => {
    const first = '今天下午4点BTC期权月度到期前，5万还没站稳，这会儿冲进去的钱很可能被到期日那一下收走。'
    expect(finalReadyOf(readyRun({
      body: `【正文】\n${first}\n\n${'正'.repeat(220)}`,
      title: `【标题】${first}`,
      bodyAt: '2026-12-25T00:01:00.000Z', finalAt: '2026-12-25T00:03:00.000Z'
    }))).toBe(false)
  })

  it('与快照同序：正文棒标题恰好等于正文首句、终审给了有效审定标题 → 以终审标题为准', () => {
    const first = '今天下午4点BTC期权月度到期前，5万还没站稳，这会儿冲进去的钱很可能被到期日那一下收走。'
    const steps = [
      stepOf(6, '正文', `【标题】${first}\n【正文】\n${first}\n\n${'正'.repeat(220)}`, '2026-12-25T00:01:00.000Z'),
      stepOf(7, '终审', '结论：过\n理由：标题成品且与正文一致', '2026-12-25T00:03:00.000Z', { title: '最终审定的成品标题' })
    ]
    expect(finalReadyOf(runOf(steps))).toBe(true)
  })

  it('A107：终审 fields.title 空时标题取正文棒有效标题；终审「标题：」评语不当标题，也不拿它救活无效标题', () => {
    expect(finalReadyOf(readyRun({
      finalReview: '结论：过\n\n标题：算力新高不是利好，是成本线在抬（38 字符）→ 过。是成品标题；评语'
    }))).toBe(true)
    expect(finalReadyOf(readyRun({
      title: '【标题】', finalReview: '结论：过\n标题：评语里的标题'
    }))).toBe(false)
    expect(finalReadyOf(readyRun({
      title: '【标题】', finalReview: '结论：过\n最终标题：最终审定的成品标题'
    }))).toBe(true)
  })
})

describe('§9.47/§9.50 终审不过的退回目标与多轮计数', () => {
  it('新 8 棒正文/标题问题一律回正文棒 6；旧 9 棒路径正文回 6、标题回 7', () => {
    expect(finalReviewRedoTargetOf('结论：不过：改正文第 2 处，数字对不上')).toBe(6)
    expect(finalReviewRedoTargetOf('结论：不过：改第 2 处')).toBe(6)
    expect(finalReviewRedoTargetOf('结论：不过：改标题，标题不是成品')).toBe(6)
    expect(finalReviewRedoTargetOf('结论：不过：改正文第 1 处，同时改标题')).toBe(6)
    expect(finalReviewRedoTargetOf('结论：不过：改标题', { legacyNineStep: true })).toBe(7)
    expect(finalReviewRedoTargetOf('结论：不过：改正文第 1 处', { legacyNineStep: true })).toBe(6)
  })

  it('退回轮次只数正文/标题 redo（6/7），开工卡 redo=4 不占；最多 3 轮', () => {
    expect(FINAL_REVIEW_MAX_REDO_ROUNDS).toBe(3)
    expect(finalReviewRedoCountOf({ redoSteps: [4] })).toBe(0)
    expect(finalReviewRedoCountOf({ redoSteps: [4, 6, 7, 6] })).toBe(3)
  })

  it('redoPending 纯判定：终审不过且未到 3 轮才返回；3 轮后/结论没写清/终审过/未终审都返回 undefined', () => {
    expect(finalReviewRedoPendingOf(readyRun({ finalReview: '结论：不过：改正文第 2 处' }))).toMatchObject({ stepIndex: 6, stepName: '正文' })
    expect(finalReviewRedoPendingOf(readyRun({ finalReview: '结论：不过：改标题' }))).toMatchObject({ stepIndex: 6 })
    expect(finalReviewRedoPendingOf(readyRun({ finalReview: '结论：' }))).toBeUndefined()
    expect(finalReviewRedoPendingOf(readyRun({ finalReview: '结论：过\n理由：对错齐' }))).toBeUndefined()
    expect(finalReviewRedoPendingOf({ ...readyRun({ finalReview: '结论：不过：改正文第 2 处' }), redoSteps: [6, 6, 6] })).toBeUndefined()
    expect(finalReviewRedoPendingOf({ ...readyRun({ finalReview: '结论：不过：改正文第 2 处' }), redoSteps: [6, 6] })).toMatchObject({ stepIndex: 6 })
    expect(finalReviewRedoPendingOf(legacyNineRun('结论：不过：改标题', [6, 7, 6]))).toBeUndefined()
    expect(finalReviewRedoPendingOf(legacyNineRun('结论：不过：改标题', [7]))).toMatchObject({ stepIndex: 7, stepName: '标题' })
    expect(finalReviewRedoPendingOf(legacyNineRun('结论：不过：改正文第 1 处', [6]))).toMatchObject({ stepIndex: 6, stepName: '正文' })
  })
})

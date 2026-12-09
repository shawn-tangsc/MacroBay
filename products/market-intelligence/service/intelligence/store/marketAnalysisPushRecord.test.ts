import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { readAnalysisPushOutcome, recordAnalysisPushOutcome } from './marketAnalysisPushRecord'

/**
 * 推送结局那一行（2026-12-09）：一次运行一个结局，**只写一次**。
 *
 * 这张表存在的理由就是「第二天查得到」：日志会轮转，读者问「昨晚那条为什么没响」时，
 * 我们要能从库里答 `pushed` / `skipped + 原因` / `failed + 原因`。
 */
const database = () => new DatabaseSync(':memory:')

describe('推送结局记录', () => {
  it('records one outcome per run and reads it back', () => {
    const db = database()
    recordAnalysisPushOutcome(db, { runId: 'mi-ar-1', state: 'skipped', reason: 'market-state-gap', recordedAt: '2026-12-09T12:48:37.886Z' })
    expect(readAnalysisPushOutcome(db, 'mi-ar-1')).toEqual({
      runId: 'mi-ar-1', state: 'skipped', reason: 'market-state-gap', recordedAt: '2026-12-09T12:48:37.886Z'
    })
  })

  it('keeps the first outcome: a second write for the same run does not overwrite it', () => {
    // 覆盖等于把「当时到底推没推」改掉——和摘要覆盖是同一个错误。
    const db = database()
    recordAnalysisPushOutcome(db, { runId: 'mi-ar-1', state: 'pushed', recordedAt: '2026-12-09T12:00:00.000Z' })
    recordAnalysisPushOutcome(db, { runId: 'mi-ar-1', state: 'failed', reason: 'late-retry', recordedAt: '2026-12-09T13:00:00.000Z' })
    expect(readAnalysisPushOutcome(db, 'mi-ar-1')).toMatchObject({ state: 'pushed' })
  })

  it('answers "no record" with undefined, never with a guessed state', () => {
    // 没有这一行 = 这次运行没有记录（旧版本/还没走到推送），**不解释成「没推」**。
    expect(readAnalysisPushOutcome(database(), 'mi-ar-missing')).toBeUndefined()
  })

  it('answers "no record" on a database that has never written one (old versions)', () => {
    // 表不存在 = 这个库从来没有推送记录，不是读失败；真正的库错误会照常抛出。
    expect(readAnalysisPushOutcome(database(), 'mi-ar-never')).toBeUndefined()
  })

  it('keeps the reason it was given (the caller decides whether it applies)', () => {
    const db = database()
    recordAnalysisPushOutcome(db, { runId: 'mi-ar-2', state: 'pushed', reason: 'not-applicable', recordedAt: '2026-12-09T12:10:00.000Z' })
    // 写入端允许带 reason，但读出来时 pushed 就是 pushed——界面上「推了」不该附带一个跳过原因。
    expect(readAnalysisPushOutcome(db, 'mi-ar-2')).toEqual({
      runId: 'mi-ar-2', state: 'pushed', reason: 'not-applicable', recordedAt: '2026-12-09T12:10:00.000Z'
    })
  })
})

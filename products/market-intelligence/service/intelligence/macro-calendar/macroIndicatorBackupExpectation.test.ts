import { describe, expect, it } from 'vitest'

import { macroIndicatorBackupExpectationSources, backupExpectationIndicatorIdOf } from './macroIndicatorBackupExpectationSources'
import { applyBackupExpectation, type MacroIndicatorBackupExpectation, type MacroIndicatorCardFact } from './macroIndicatorCardFacts'
import { formatIndicatorCardValue } from '../../../contracts/macro/macroIndicatorCardDisplay'

/**
 * **借备源预期**的判据（用户 2026-11 拍板，Chief 2026-11-27 落地）。
 *
 * 判据只有一条：备源那一行自己的实际值与卡片显示的实际值，同期同测度、按卡片显示精度
 * 四舍五入后**完全相等**，才许用它的预期算高低。对不上就不借、不出标记，理由走闭集。
 *
 * 三条边界各有用例：期次对不上、备源没预期、实际值对不上——**三种理由分开**，
 * 出问题时才知道是口径不对还是数据没到（用户 2026-11-11：状态/理由不许自由文本）。
 */

type Fact = MacroIndicatorCardFact

const fact = (over: Partial<Fact> = {}): Fact => ({
  metricKey: 'US.CORE_PCE.SA.YOY',
  state: 'provided',
  period: '2026-10',
  value: 3.3,
  unit: 'percent',
  releasedAt: '2026-11-25T13:30:00.000Z',
  ...over
})

const backup = (over: Partial<MacroIndicatorBackupExpectation> = {}): MacroIndicatorBackupExpectation => ({
  indicatorId: '9312',
  period: '2026-10',
  observedAt: '2026-11-26T00:27:45.000Z',
  actual: 3.3,
  consensus: 3.2,
  ...over
})


/**
 * **声明表的精确集合**（`metricRenameDrill.test.ts` 守卫 D 要求的第 2 种正当形式）。
 *
 * 这张表按卡片码声明「可以借哪一行的预期」，所以它被登记为数据表；登记的前提是「多一条就看得见」：
 * 这份断言钉住登记的**正好是这四个码、四个 id**——加一格卡片、换一个备源，都必须改到这里。
 * 名字（`sourceLabel`）不参与匹配，因此不在断言里。
 */
it('declares exactly the four PCE cells and their four source ids', () => {
  expect(macroIndicatorBackupExpectationSources.map((source) => source.metricKey)).toEqual([
    'US.PCE.SA.YOY', 'US.PCE.SA.MOM', 'US.CORE_PCE.SA.YOY', 'US.CORE_PCE.SA.MOM'
  ])
  expect(macroIndicatorBackupExpectationSources.map((source) => source.indicatorId)).toEqual([
    '9310', '9311', '9312', '9313'
  ])
  // 没登记的码没有备源：查表函数对任何码都给同一个答案（不猜、不回落到别的行）。
  expect(backupExpectationIndicatorIdOf('US.NONFARM.SA.CHANGE')).toBeUndefined()
})

describe('applyBackupExpectation', () => {
  it('borrows the survey expectation when the backup actual equals the card actual at display precision', () => {
    const decision = applyBackupExpectation({ fact: fact(), kind: 'yoy', backup: backup() })
    expect(decision.rejected).toBeUndefined()
    expect(decision.fact.consensus).toEqual({
      value: 3.2,
      provenance: 'source-survey',
      asOf: '2026-11-26T00:27:45.000Z'
    })
    // 主值不受影响：借的只是预期。
    expect(decision.fact.value).toBe(3.3)
    expect(decision.fact.period).toBe('2026-10')
  })

  it('compares the two actual values through the card formatter, not a second rounding', () => {
    // 卡片对 percent 只显示一位小数：3.30 与 3.3 在读者眼前是同一个数，必须判等。
    expect(formatIndicatorCardValue(3.3, 'yoy')).toBe(formatIndicatorCardValue(3.3, 'yoy'))
    expect(applyBackupExpectation({ fact: fact(), kind: 'yoy', backup: backup({ actual: 3.3 }) }).rejected)
      .toBeUndefined()
    // .x5 边界：两边走同一个 toFixed(1)，不会一边 3.3 一边 3.2。
    expect(formatIndicatorCardValue(3.25, 'yoy')).toBe('3.3%')
    expect(applyBackupExpectation({ fact: fact({ value: 3.25 }), kind: 'yoy', backup: backup({ actual: 3.25 }) })
      .rejected).toBeUndefined()
  })

  it('rejects with backup-actual-mismatch when the backup actual differs, and shows no mark', () => {
    const decision = applyBackupExpectation({ fact: fact(), kind: 'yoy', backup: backup({ actual: 3.4 }) })
    expect(decision.rejected).toBe('backup-actual-mismatch')
    // 「标记真的不出现」的判据：事实里没有共识，卡片那一格就渲染不出高于/低于预期。
    expect(decision.fact.consensus).toBeUndefined()
    expect(decision.fact.value).toBe(3.3)
  })

  it('rejects when the card actual is missing (nothing to compare against)', () => {
    const decision = applyBackupExpectation({ fact: fact({ value: undefined }), kind: 'yoy', backup: backup() })
    expect(decision.rejected).toBe('backup-actual-mismatch')
    expect(decision.fact.consensus).toBeUndefined()
  })

  it('rejects with backup-period-mismatch when the periods differ', () => {
    const decision = applyBackupExpectation({ fact: fact(), kind: 'yoy', backup: backup({ period: '2026-09' }) })
    expect(decision.rejected).toBe('backup-period-mismatch')
    expect(decision.fact.consensus).toBeUndefined()
  })

  it('rejects with backup-period-mismatch when the card period is unknown', () => {
    expect(applyBackupExpectation({ fact: fact({ period: undefined }), kind: 'yoy', backup: backup() }).rejected)
      .toBe('backup-period-mismatch')
  })

  it('rejects with backup-consensus-missing when the backup row carries no expectation', () => {
    const decision = applyBackupExpectation({ fact: fact(), kind: 'yoy', backup: backup({ consensus: undefined }) })
    expect(decision.rejected).toBe('backup-consensus-missing')
    expect(decision.fact.consensus).toBeUndefined()
  })

  it('never overrides an expectation the primary source already gave', () => {
    const original = fact({ consensus: { value: 3.9, provenance: 'source-survey', asOf: '2026-11-13T09:45:00.000Z' } })
    const decision = applyBackupExpectation({ fact: original, kind: 'yoy', backup: backup() })
    expect(decision.rejected).toBeUndefined()
    expect(decision.fact).toBe(original)
  })

  it('borrows nothing when no backup row is registered for the cell', () => {
    const decision = applyBackupExpectation({ fact: fact(), kind: 'yoy' })
    expect(decision.rejected).toBeUndefined()
    expect(decision.fact.consensus).toBeUndefined()
  })

  it('uses the row kind for precision: thousands compare as rounded K, not raw numbers', () => {
    const payrolls = fact({ metricKey: 'US.NONFARM.SA.CHANGE', value: 165_000, unit: 'thousands' })
    expect(applyBackupExpectation({
      fact: payrolls, kind: 'change', backup: backup({ actual: 165_000, consensus: 170_000 })
    }).rejected).toBeUndefined()
    // 165000 与 166000 在卡片上都写成 +165K / +166K：不同，不借。
    expect(applyBackupExpectation({
      fact: payrolls, kind: 'change', backup: backup({ actual: 166_000 })
    }).rejected).toBe('backup-actual-mismatch')
  })
})

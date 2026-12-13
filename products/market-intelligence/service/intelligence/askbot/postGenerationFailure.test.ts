/**
 * 失败原因那一句（用户 2026-12-14 真机：「卡在 巳蛇 · 新闻编辑部…」不是原因，只写了谁卡住）。
 *
 * 硬口径（Chief 2026-12-14）：
 * 1. detail 写「为什么没成」，人话，先说原因；
 * 2. 「卡在 X」这种只写人的说法不许再当原因，要提人放在原因之后（括号里）；
 * 3. 一句话内说清，长度可控，不带内部码、不带「第 N 棒」。
 */
import { describe, expect, it } from 'vitest'

import {
  FAILURE_DETAIL_MAX_CHARS,
  hardCapFailureOf,
  noReasonFailureOf,
  prepMissingFailureOf,
  reviewFailureOf,
  reviewRejectFailureOf,
  reviewUndecidedFailureOf,
  timeoutFailureOf,
  undeliveredFailureOf
} from './postGenerationFailure'

const SNAKE = '巳蛇 · 新闻编辑部'
const WRITER = '墨鳞 · 深度'

/** 每句都过一遍硬口径：先说原因（不以「卡在」开头）、一句话、不带内部码与棒次。 */
const expectHuman = (text: string): void => {
  expect(text.startsWith('卡在')).toBe(false)
  expect(text).not.toContain('\n')
  expect(text).not.toMatch(/第\s*\d+\s*棒/u)
  expect(text).not.toMatch(/create-room-refused|bot\/refused/u)
  expect([...text].length).toBeLessThanOrEqual(FAILURE_DETAIL_MAX_CHARS)
}

describe('失败原因那句（先说为什么，后说谁）', () => {
  it('审稿连续打回：写清打回、轮次、审稿人；不再拿「卡在 X」当原因', () => {
    const text = reviewRejectFailureOf('正文', 2, SNAKE)
    expect(text).toBe(`审正文连续 2 轮打回，仍未通过（审稿人：${SNAKE}）`)
    expect(text).toContain('打回')
    expect(text).toContain('2 轮')
    expect(text).toContain(SNAKE)
    expectHuman(text)
  })

  it('某一步没交：先写没交什么，再在括号里说是谁的活', () => {
    const text = undeliveredFailureOf('正文', WRITER)
    expect(text).toBe(`正文还没交，流程停在这一步（写手：${WRITER}）`)
    expectHuman(text)
  })

  it('审稿结论二选一：写了「打回」才写打回与轮次；没写就不许编成打回', () => {
    expect(reviewFailureOf('正文', '审稿打回（不过），等改稿后再审', 2, SNAKE)).toContain('连续 2 轮打回')
    expect(reviewFailureOf('正文', '审稿结论还没落定（空）', 2, SNAKE)).not.toContain('打回')
  })

  it('开工卡缺项：缺哪项先说，人放括号里', () => {
    const text = prepMissingFailureOf(['体裁', '版面'], WRITER)
    expect(text).toBe(`开工卡缺 体裁、版面，没进写手那一步（写手：${WRITER}）`)
    expectHuman(text)
  })

  it('审稿没写清结论：如实说没落定，不编成「打回」', () => {
    const text = reviewUndecidedFailureOf('正文', SNAKE)
    expect(text).toContain('没写清')
    expect(text).not.toContain('打回')
    expect(text).toContain(SNAKE)
    expectHuman(text)
  })

  it('到点认输：写多久没走完、停在哪一步、在等谁、最后一句是谁说的', () => {
    const text = timeoutFailureOf({ limitSeconds: 600, stage: '正文', waitingFor: WRITER, lastSaidBy: SNAKE })
    expect(text).toBe(`超时：10 分钟内没走完，停在正文（等的是 ${WRITER}；最后一句是 ${SNAKE}）`)
    expectHuman(text)
    // 认不出在等谁时那一段不出现（不写「未知」占位）。
    expect(timeoutFailureOf({ limitSeconds: 600, stage: '正文', lastSaidBy: SNAKE }))
      .toBe(`超时：10 分钟内没走完，停在正文（最后一句是 ${SNAKE}）`)
  })

  it('到点又另有缺项：缺项本身当原因，超时只作说明', () => {
    const text = timeoutFailureOf({ limitSeconds: 600, stage: '开工卡', lastSaidBy: WRITER, extra: '开工卡缺 体裁' })
    expect(text.startsWith('开工卡缺 体裁')).toBe(true)
    expect(text).toContain('超时')
    expect(text).toContain(WRITER)
    expectHuman(text)
  })

  it('最后一句拿不到发言者：不写「未知」占位，只写停在哪', () => {
    const text = timeoutFailureOf({ limitSeconds: 600, stage: '审标题', lastSaidBy: '' })
    expect(text).toBe('超时：10 分钟内没走完，停在审标题（最后一句没人认得出是谁）')
    expectHuman(text)
  })

  it('兜底上限那一句：写明是兜底、停在哪、等的是谁、最后一句是谁（不写成「超时」）', () => {
    const text = hardCapFailureOf({ limitSeconds: 3600, stage: '审标题', waitingFor: SNAKE, lastSaidBy: WRITER })
    expect(text).toBe('到了兜底上限 60 分钟，还没结算，停在审标题（等的是 ' + SNAKE + '；最后一句是 ' + WRITER + '）')
    expect(text).not.toContain('超时')
    expectHuman(text)
  })

  it('连原因都拿不到：如实写「未记录」，不编', () => {
    const text = noReasonFailureOf(WRITER)
    expect(text).toBe(`没走完，原因未记录（写手：${WRITER}）`)
    expectHuman(text)
  })
})

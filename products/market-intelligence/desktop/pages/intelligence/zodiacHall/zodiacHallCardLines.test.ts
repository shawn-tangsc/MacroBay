import { describe, expect, it } from 'vitest'

import { broadcastSummaryLineOf, failedReasonLineOf, FAILED_REASON_MAX } from './zodiacHallCardLines'

/**
 * 播报行那一条「期次 · 发布日 · 摘要」（Chief 2026-12-11）。
 *
 * 三条槽位各缺各不印；**缺摘要整行不渲染**；普通行（没有期次/发布日）不归这里，走原来的摘要行。
 * 渲染侧只做槽位与分隔符，不往句子里加任何词——句子归写侧的 `payload.summary`。
 */
const BROADCAST_PARAMS = Object.freeze({
  trigger: 'calendar-broadcast',
  object: 'CPI 年率 · 美国',
  period: '2026-11 期',
  releasedOn: '12-10 发布'
})

const SUMMARY = '预期 3.7% · 待公布'
const row = (
  titleParams: Record<string, unknown> = BROADCAST_PARAMS,
  summary: string | null = SUMMARY
): { titleParams: Record<string, unknown>; summary?: string } => ({
  titleParams,
  ...(summary === null ? {} : { summary })
})

describe('播报行摘要位：{period} · {releasedOn} · {summary}', () => {
  it('三槽齐全 → 一条数据行，顺序固定', () => {
    expect(broadcastSummaryLineOf(row())).toBe('2026-11 期 · 12-10 发布 · 预期 3.7% · 待公布')
  })

  it('缺期次：不印空槽，不是留一个「·」占位', () => {
    const { period: _period, ...withoutPeriod } = BROADCAST_PARAMS
    expect(broadcastSummaryLineOf(row(withoutPeriod))).toBe('12-10 发布 · 预期 3.7% · 待公布')
  })

  it('缺发布日：期次与摘要照印，中间只留一个分隔符', () => {
    const { releasedOn: _releasedOn, ...withoutReleasedOn } = BROADCAST_PARAMS
    expect(broadcastSummaryLineOf(row(withoutReleasedOn))).toBe('2026-11 期 · 预期 3.7% · 待公布')
  })

  it('缺摘要：整行不渲染（期次与发布日也不单独成行）', () => {
    expect(broadcastSummaryLineOf(row(BROADCAST_PARAMS, null))).toBeNull()
    expect(broadcastSummaryLineOf(row(BROADCAST_PARAMS, '   '))).toBeNull()
  })

  it('普通行（没有期次/发布日）→ null，普通摘要行接管，不另起一条', () => {
    expect(broadcastSummaryLineOf(row({ trigger: 'calendar-broadcast', object: 'CPI 年率' }))).toBeNull()
  })

  it('参数全是空白：不算播报行，交回普通摘要行，不印连续分隔符', () => {
    expect(broadcastSummaryLineOf(row({ ...BROADCAST_PARAMS, period: '  ', releasedOn: '' }))).toBeNull()
  })
})

describe('失败行第二行的原因（用户 2026-12-13 真机：只有对象、没有原因）', () => {
  const UNRECORDED = '未记录原因'

  it('① failed 行带上人话原因，且不印内部码', () => {
    const line = failedReasonLineOf({
      status: 'failed',
      payload: { detail: '建群失败：create-room-refused: bot/refused · Another group chat is already called "巳蛇 · 生成帖子 · 某帖"' },
      unrecordedText: UNRECORDED
    })
    expect(line).toContain('建群失败')
    expect(line).toContain('Another group chat is already called')
    for (const code of ['create-room-refused', 'bot/refused', 'requestKey', 'runId']) {
      expect(line).not.toContain(code)
    }
  })

  it('② 长原因截断成一行（不超过上限 + 省略号），不换行', () => {
    const line = failedReasonLineOf({
      status: 'failed',
      payload: { detail: '卡在 巳蛇 · 新闻编辑部（第 3 棒：审稿连续三轮打回仍未通过，素材里的读数与正文对不上，需要重新核对后重写）' },
      unrecordedText: UNRECORDED
    })
    expect(line.length).toBeLessThanOrEqual(FAILED_REASON_MAX + 1)
    expect(line.endsWith('…')).toBe(true)
    expect(line).not.toContain('\n')
    // 只取第一句：后面那句不跟上来。
    expect(line).not.toContain('需要重新核对')
  })

  it('③ 成功行与进行中行不出现原因（逐字不变）', () => {
    expect(failedReasonLineOf({ status: 'succeeded', payload: { detail: '已完成' }, unrecordedText: UNRECORDED })).toBe('')
    expect(failedReasonLineOf({ status: 'running', payload: { detail: '还在跑 · 第 1 轮' }, unrecordedText: UNRECORDED })).toBe('')
  })

  it('④ 读不到 payload、或只剩英文码：写「未记录原因」，不空着也不印码', () => {
    expect(failedReasonLineOf({ status: 'failed', unrecordedText: UNRECORDED })).toBe(UNRECORDED)
    expect(failedReasonLineOf({ status: 'failed', payload: { detail: 'draft-rejected: no-draft' }, unrecordedText: UNRECORDED })).toBe(UNRECORDED)
  })
})

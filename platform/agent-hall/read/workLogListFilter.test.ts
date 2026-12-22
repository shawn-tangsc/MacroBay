import { describe, expect, it } from 'vitest'

import { isReportableWorkLogOf } from './workLogListFilter'

/**
 * 固定角色（chief / channel-bot）不进任务列表（用户 2026-12-18 决定，推翻 2026-12-13 的
 * 「固定角色恒进殿」）：它们的动作只从 zsh 流水看，列表里连 running / failed 也不出现。
 */
describe('固定角色不进任务列表', () => {
  it.each(['chief', 'channel-bot'] as const)('%s 的 running / failed / 有对象行都不算可汇报', (actorKey) => {
    expect(isReportableWorkLogOf({
      actorKey, status: 'running', titleParams: { object: '拉人进群' }, detailRef: {}
    })).toBe(false)
    expect(isReportableWorkLogOf({
      actorKey, status: 'failed', titleParams: {}, detailRef: {}
    })).toBe(false)
    expect(isReportableWorkLogOf({
      actorKey, status: 'succeeded', titleParams: {}, summary: '频道应答', detailRef: {}
    })).toBe(false)
  })

  it('生肖行的 running / failed 仍必留', () => {
    expect(isReportableWorkLogOf({ actorKey: 'zodiac-snake', status: 'running', titleParams: {}, detailRef: {} })).toBe(true)
    expect(isReportableWorkLogOf({ actorKey: 'zodiac-snake', status: 'failed', titleParams: {}, detailRef: {} })).toBe(true)
  })

  it('stopped（已中止，含 stale 运行）只带原因句时也可汇报；skipped 仍不进殿（2026-12-20）', () => {
    expect(isReportableWorkLogOf({
      actorKey: 'zodiac-monkey', status: 'stopped', payload: { detail: '事件已过时效，按规则不解读、也不推送。' }, titleParams: {}, detailRef: {}
    })).toBe(true)
    // 没原因、也没对象/摘要：仍不算可汇报。
    expect(isReportableWorkLogOf({ actorKey: 'zodiac-monkey', status: 'stopped', titleParams: {}, detailRef: {} })).toBe(false)
    // skipped 不因 payload.detail 放行。
    expect(isReportableWorkLogOf({
      actorKey: 'zodiac-monkey', status: 'skipped', payload: { detail: '第一问权重评分有效但低于进列表门槛。' }, titleParams: {}, detailRef: {}
    })).toBe(false)
  })
})

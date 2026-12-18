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
})

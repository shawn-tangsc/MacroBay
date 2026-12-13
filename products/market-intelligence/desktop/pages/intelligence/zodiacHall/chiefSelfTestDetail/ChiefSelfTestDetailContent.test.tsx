import { describe, expect, it } from 'vitest'

import {
  chiefSelfTestGroupsOf,
  chiefSelfTestHeadlineOf,
  chiefSelfTestStepsOf,
  type ChiefSelfTestPayload
} from './ChiefSelfTestDetailContent'

/**
 * 「小道童 · 测试群能力」详情（用户 2026-12-12，照 演示-大纲已填.html）三条守卫：
 * ① 每步的原文与用时都看得到；② 缺字段整组不出现（不写「暂无」）；③ 顶部一行写清通过/失败 + 用时 + 送达。
 */
const payload: ChiefSelfTestPayload = {
  roomName: '测试 · 二人接龙 · 23:16',
  members: ['午马 · 复盘台', '亥猪 · 交易厅'],
  calledFirst: '午马 · 复盘台',
  handoff: '午马 · 复盘台 → 亥猪 · 交易厅',
  steps: [
    { at: '01:02', actor: '午马 · 复盘台', data: '随机数 0.37', ms: 3400 },
    { at: '01:02', actor: '亥猪 · 交易厅', data: '随机数 0.82', ms: 2100 }
  ],
  ok: true,
  detail: '通过',
  seconds: 11,
  channel: 'telegram'
}

describe('小道童 · 测试群能力：详情三块', () => {
  it('① 步骤行保留每步的原文与用时', () => {
    const steps = chiefSelfTestStepsOf(payload)
    expect(steps).toHaveLength(2)
    expect(steps[0]).toEqual({ at: '01:02', actor: '午马 · 复盘台', data: '随机数 0.37', ms: '3.4 秒' })
    expect(steps[1]!.data).toBe('随机数 0.82')
  })

  it('② 分组框始终出现（用户 2026-12-13 选 A）：没有内容时这一组为空数组、由渲染写一行「暂无记录」', () => {
    // 规范 §12.7 A：分组框不许整块消失；空组只留标题，展开一行「暂无记录」。
    expect(chiefSelfTestGroupsOf({}).map((group) => group.title)).toEqual(['开工前', '产物', '群与协作'])
    expect(chiefSelfTestGroupsOf({}).every((group) => group.rows.length === 0)).toBe(true)
    const onlyRoom = chiefSelfTestGroupsOf({ roomName: '测试 · 二人接龙 · 01:00' })
    expect(onlyRoom.map((group) => group.title)).toEqual(['开工前', '产物', '群与协作'])
    expect(onlyRoom[0]!.rows).toEqual([{ label: '群名', value: '测试 · 二人接龙 · 01:00' }])
  })

  it('③ 顶部一行：通过 + 用时 + 送达；失败写卡在哪', () => {
    expect(chiefSelfTestHeadlineOf(payload)).toBe('通过 · 11 秒 · 手机已送达 · telegram')
    expect(chiefSelfTestHeadlineOf({ ok: false, seconds: 60, detail: '卡在点名：午马 · 复盘台 一直没开口' }))
      .toBe('失败 · 60 秒 · 卡在点名：午马 · 复盘台 一直没开口')
  })
})

import { describe, expect, it } from 'vitest'

import { makeNewsroomTime } from './newsroomTime'
import { workLogActorLabelKeyOf, workLogStatusViewOf, workLogTimeTextOf } from './newsroomWorkLogModel'

const time = makeNewsroomTime('UTC', 'en-US')
const NOW = '2026-12-23T08:00:00.000Z'

describe('最近工作记录视图模型', () => {
  it('时刻：当天 HH:MM；非今天带 MM-DD；非法/缺失返回 undefined（界面显示 —）', () => {
    expect(workLogTimeTextOf('2026-12-23T07:05:00.000Z', time, NOW)).toBe('07:05')
    expect(workLogTimeTextOf('2026-12-22T23:05:00.000Z', time, NOW)).toBe('12-22 23:05')
    expect(workLogTimeTextOf('2025-12-31T23:05:00.000Z', time, NOW)).toBe('12-31 23:05')
    expect(workLogTimeTextOf('', time, NOW)).toBeUndefined()
    expect(workLogTimeTextOf('not-a-date', time, NOW)).toBeUndefined()
  })

  it('状态词与芯片档位固定；旧值映射与未知状态兜底', () => {
    expect(workLogStatusViewOf('queued')).toMatchObject({ labelKey: 'pages.weMedia.newsroom.worklog.status.queued', code: 'queued' })
    expect(workLogStatusViewOf('running')).toMatchObject({ code: 'running' })
    expect(workLogStatusViewOf('succeeded')).toMatchObject({ code: 'succeeded' })
    expect(workLogStatusViewOf('recorded')).toEqual(workLogStatusViewOf('succeeded'))
    expect(workLogStatusViewOf('failed')).toMatchObject({ code: 'failed' })
    expect(workLogStatusViewOf('refused')).toMatchObject({ code: 'refused' })
    expect(workLogStatusViewOf('stopped')).toMatchObject({ code: 'stopped' })
    expect(workLogStatusViewOf('abandoned')).toEqual(workLogStatusViewOf('stopped'))
    expect(workLogStatusViewOf('skipped')).toMatchObject({ code: 'skipped' })
    expect(workLogStatusViewOf('mystery')).toMatchObject({ labelKey: 'pages.weMedia.newsroom.worklog.status.unknown', code: 'unknown' })
  })

  it('执行者映射到真实角色名键；未登记角色不露内部 id', () => {
    expect(workLogActorLabelKeyOf('zodiac-snake')).toBe('pages.weMedia.newsroom.role.snake')
    expect(workLogActorLabelKeyOf('publish-writer-molin')).toBe('pages.weMedia.newsroom.role.mo')
    expect(workLogActorLabelKeyOf('publish-material-canglin')).toBe('pages.weMedia.newsroom.role.cang')
    expect(workLogActorLabelKeyOf('mystery-actor')).toBe('pages.weMedia.newsroom.worklog.actorUnknown')
    // postgen 记录优先用 steps 最后一棒的真实经手人，不按署名的 actorKey 一律显示巳蛇。
    expect(workLogActorLabelKeyOf('zodiac-snake', '墨鳞 · 观点评论')).toBe('pages.weMedia.newsroom.role.mo')
    expect(workLogActorLabelKeyOf('zodiac-snake', '苍鳞 · 素材')).toBe('pages.weMedia.newsroom.role.cang')
    expect(workLogActorLabelKeyOf('zodiac-snake', 'Snake')).toBe('pages.weMedia.newsroom.role.snake')
    // 末棒认不出 → 回落 actorKey；actorKey 也认不出才显示未记录角色。
    expect(workLogActorLabelKeyOf('zodiac-snake', '陌生角色')).toBe('pages.weMedia.newsroom.role.snake')
    expect(workLogActorLabelKeyOf('mystery-actor', '陌生角色')).toBe('pages.weMedia.newsroom.worklog.actorUnknown')
    // running 缺当前棒：明确标记直接走未记录角色，不回落最后一棒/actorKey（不冒充巳蛇）。
    expect(workLogActorLabelKeyOf('zodiac-snake', undefined, true)).toBe('pages.weMedia.newsroom.worklog.actorUnknown')
    expect(workLogActorLabelKeyOf('zodiac-snake', '墨鳞 · 观点评论', true)).toBe('pages.weMedia.newsroom.worklog.actorUnknown')
  })
})

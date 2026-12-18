/**
 * 壳层殿 UI 的静态文案与工具判据（B2b）：壳文案走 platformText.agentHall；状态词不印键名；
 * 头像 URL 缺就退化；百分比两位、监看只在 running 行生效。
 */
import { describe, expect, it } from 'vitest'

import { agentAvatarUrlOf, registerAgentAvatarUrls, resetAgentAvatarUrlsForTests } from '@platform/agent-hall/desktop/avatarUrls'

import { actorColorOf, actorRingStyleOf, ACTOR_RING_FALLBACK } from './actorColors'
import { lastProgressOf, monitorPillStateOf, monitorReasonOf } from './monitor'
import { levelText, percentInText, percentSigned, percentShort } from './percent'
import { fillHallParams, hallCopyOf, hallTextOf, statusWordOf, toneOf } from './text'

describe('壳殿文案与状态词', () => {
  it('状态词从生命周期取值，未知状态原样退回键名不印出', () => {
    const zh = hallCopyOf('zh-CN')
    expect(statusWordOf(zh, 'succeeded')).toBe('已完成')
    expect(statusWordOf(zh, 'stopped')).toBe('已中止')
    expect(statusWordOf(zh, 'abandoned')).toBe('已中止')
    expect(statusWordOf(zh, 'weird-state')).toBe('weird-state')
    expect(hallTextOf(zh, 'status.stopped')).toBe('已中止')
    expect(hallTextOf(zh, 'title')).toBe('十二生肖殿')
    expect(hallCopyOf('en-US').title).toBe('Zodiac hall')
  })

  it('参数替换与色调', () => {
    const zh = hallCopyOf('zh-CN')
    expect(fillHallParams(hallTextOf(zh, 'newRecords'), { count: 3 })).toBe('3 条新记录')
    expect(toneOf('succeeded')).toBe('ok')
    expect(toneOf('stopped')).toBe('warn')
    expect(toneOf('failed')).toBe('bad')
  })
})

describe('头像颜色与 URL', () => {
  it('名册 color 名 → 色值；没有或未知回中性灰；未启用降饱和', () => {
    expect(actorColorOf('sky')).toBe('#0ea5e9')
    expect(actorColorOf('teal')).toBe('#0d9488')
    expect(actorColorOf('bronze')).toBe('#d4a24a')
    expect(ACTOR_RING_FALLBACK).toBe('#7e86a8')
    expect(actorColorOf(undefined)).toBe(ACTOR_RING_FALLBACK)
    expect(actorColorOf('not-a-color')).toBe(ACTOR_RING_FALLBACK)
    expect(actorRingStyleOf({ color: 'sky', enabled: false })).toMatchObject({
      '--actor-ring-alpha': '0.45',
      '--actor-ring-saturate': '0.35'
    })
  })

  it('头像 URL 表缺项返回 undefined（退化色环，不编图）', () => {
    resetAgentAvatarUrlsForTests()
    registerAgentAvatarUrls({ 'lead-a': '/asset/a.png' })
    expect(agentAvatarUrlOf('lead-a')).toBe('/asset/a.png')
    expect(agentAvatarUrlOf('lead-b')).toBeUndefined()
  })
})

describe('监看与百分比', () => {
  it('监看只对 running 行生效；stalled 才给原因；lastProgress 需 lastProgressAt', () => {
    const stalled = { state: 'stalled', reason: '12 分钟没进展', lastProgressAt: '2026-12-17T10:00:00.000Z', lastCheckedAt: '2026-12-17T10:12:00.000Z', lastSpeaker: 'x', escalationCount: 1, lastEscalatedAt: '2026-12-17T10:12:00.000Z' } as const
    expect(monitorPillStateOf({ itemStatus: 'running', monitor: stalled })).toBe('stalled')
    expect(monitorPillStateOf({ itemStatus: 'succeeded', monitor: stalled })).toBeUndefined()
    expect(monitorReasonOf({ itemStatus: 'running', monitor: stalled })).toBe('12 分钟没进展')
    expect(lastProgressOf({ itemStatus: 'running', monitor: stalled })).toEqual({ at: '2026-12-17T10:00:00.000Z', reason: '' })
    const active = { ...stalled, state: 'active' as const, reason: '有新进展' }
    expect(lastProgressOf({ itemStatus: 'running', monitor: active })).toEqual({ at: '2026-12-17T10:00:00.000Z', reason: '有新进展' })
    expect(lastProgressOf({ itemStatus: 'failed', monitor: active })).toBeUndefined()
  })

  it('百分比两位、负号统一减号；价位千分位', () => {
    expect(percentShort(1.0456)).toBe('1.05%')
    expect(percentSigned(-0.244)).toBe('−0.24%')
    expect(percentInText('涨 0.24413494% 收 45,705')).toBe('涨 0.24% 收 45,705')
    expect(levelText(45705)).toBe('45,705')
  })
})

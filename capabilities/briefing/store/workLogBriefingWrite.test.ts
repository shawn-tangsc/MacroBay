import { describe, expect, it } from 'vitest'

import {
  BRIEFING_WORK_LOG_ACTOR_KEY,
  briefingActorDeclaration,
  briefingWorkKey,
  briefingWriteDecision,
  briefingWorkRecordContent,
  buildBriefingWorkRecord
} from '@capabilities/briefing'

describe('W4 briefing 能力侧 buildWorkRecord / 决策端口', () => {
  it('buildWorkRecord：actor 取声明、workKey 唯一拼法、标题键走声明、内容原样带出', () => {
    const content = {
      titleParams: { editionDate: '2026-12-11', windowHours: 24, periodId: 'default', newsItems: 4, macroItems: 2 },
      payload: { summary: { newsItems: 4, macroItems: 2, blocksWithContent: 6, readingsUnavailable: 0, readingsDisabled: 0, fundsRowsWithValue: 3 } }
    }
    const record = buildBriefingWorkRecord({ key: '2026-12-11:default:zh-CN', occurredAt: '2026-12-11T00:30:00.000Z', content })
    expect(record.actorKey).toBe('zodiac-rabbit')
    expect(record.actorKey).toBe(BRIEFING_WORK_LOG_ACTOR_KEY)
    expect(briefingActorDeclaration.actorKey).toBe(record.actorKey)
    expect(record.workKey).toBe('briefing:2026-12-11:default:zh-CN')
    expect(record.workKey).toBe(briefingWorkKey('2026-12-11:default:zh-CN'))
    expect(record.occurredAt).toBe('2026-12-11T00:30:00.000Z')
    expect(record.titleKey).toBe(briefingActorDeclaration.titleKeys.find((key) => key.endsWith('.aiAction')))
    expect(record.detailRef).toEqual({ edition: '2026-12-11:default:zh-CN' })
    expect(record.titleParams).toEqual(content.titleParams)
    expect(record.payload).toEqual(content.payload)
  })

  it('buildWorkRecord：没有 content 时不编 titleParams/payload', () => {
    const record = buildBriefingWorkRecord({ key: '2026-12-09:day', occurredAt: '2026-12-09T01:00:00.000Z' })
    expect(record.titleParams).toBeUndefined()
    expect(record.payload).toBeUndefined()
    expect(record.workKey).toBe('briefing:2026-12-09:day')
    expect(briefingWorkRecordContent(record)).toBeUndefined()
  })

  it('briefingWorkRecordContent：W4/W6 从记录取回写点 content，不丢掉任何一张表', () => {
    const content = {
      titleParams: { editionDate: '2026-12-11' },
      payload: { summary: { newsItems: 4 } }
    }
    const record = buildBriefingWorkRecord({ key: '2026-12-11:zh-CN:default', occurredAt: '2026-12-11T00:30:00.000Z', content })
    expect(briefingWorkRecordContent(record)).toEqual(content)
  })

  it('briefingWriteDecision：无行写、只有打卡补一条、有内容幂等跳过', () => {
    expect(briefingWriteDecision(undefined)).toBe('write')
    expect(briefingWriteDecision({ titleParams: {}, payload: { completeness: ['object'] } })).toBe('repair')
    expect(briefingWriteDecision({ titleParams: {} })).toBe('repair')
    expect(briefingWriteDecision({ titleParams: { editionDate: '2026-12-11' } })).toBe('skip')
    expect(briefingWriteDecision({ payload: { summary: { newsItems: 4 } } })).toBe('skip')
    expect(briefingWriteDecision({ titleParams: {}, payload: { summary: { newsItems: 0 } } })).toBe('skip')
  })

  it('briefingWriteDecision：兼容旧库的原始 JSON 串形态', () => {
    expect(briefingWriteDecision({ titleParams: '{}', payload: '{}' })).toBe('repair')
    expect(briefingWriteDecision({ titleParams: '{"object":"x"}', payload: '{}' })).toBe('skip')
    expect(briefingWriteDecision({ titleParams: 'null', payload: '{"completeness":["summary"]}' })).toBe('repair')
    expect(briefingWriteDecision({ titleParams: '{}', payload: '{"summary":{"newsItems":1}}' })).toBe('skip')
  })
})

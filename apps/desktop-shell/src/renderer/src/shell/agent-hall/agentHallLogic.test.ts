/**
 * B2b 壳层殿逻辑：名册派生（lead 一格 / 小弟归属 / 行内真实执行者）与卡片行拆分判据。
 */
import { describe, expect, it } from 'vitest'

import type { AgentHallDeclarationProjection, AgentHallRosterEntry } from '@platform/agent-hall/contracts/projection'

import { activityLineOf, cardHeadOf, cardSubjectOf, failedReasonLineOf, hallSecondLineOf, latestPerWorkKey } from './cardLines'
import { actorTitleOf, hallLeadActors, leadOfActor, policyOf } from './roster'

const roster: readonly AgentHallRosterEntry[] = [
  { agentId: 'lead-b', capabilityId: 'cap-b', role: 'lead', title: { 'zh-CN': '乙 · 场所B', 'en-US': 'B' }, order: 2 },
  { agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead', title: { 'zh-CN': '甲 · 场所A', 'en-US': 'A' }, color: 'sky', order: 1 },
  { agentId: 'deputy-a', capabilityId: 'cap-a', role: 'deputy', ownerAgentId: 'lead-a', title: { 'zh-CN': '小甲', 'en-US': 'Dep A' }, order: 3 },
  { agentId: 'chief', capabilityId: 'platform', role: 'fixed', title: { 'zh-CN': '主理人', 'en-US': 'Chief' }, order: 0 }
]

const declarations: readonly AgentHallDeclarationProjection[] = [
  { actorKey: 'lead-a', enabled: true, payloadSchemaVersion: 1, eventKinds: ['work'], titleKeys: [], detailRef: [], payload: { fields: [] } },
  { actorKey: 'lead-b', enabled: false, payloadSchemaVersion: 1, eventKinds: [], titleKeys: [], detailRef: [], payload: { fields: [] } },
  { actorKey: 'deputy-a', enabled: true, payloadSchemaVersion: 1, eventKinds: ['work'], titleKeys: [], detailRef: [], payload: { fields: [] } }
]

describe('壳层名册派生', () => {
  it('一格 = 名册 lead（按 order），灰着仍占格（enabled=false）；小弟不占格', () => {
    const actors = hallLeadActors(roster, declarations, 'zh-CN')
    expect(actors.map((actor) => [actor.actorKey, actor.enabled])).toEqual([
      ['lead-a', true],
      ['lead-b', false]
    ])
    expect(actors[0]).toMatchObject({ title: '甲 · 场所A', shortTitle: '甲', color: 'sky' })
  })

  it('小弟归并到所属 lead；行内取真实执行者的名字（小弟/固定角色都取得到）', () => {
    const policy = policyOf(roster)
    expect(policy.leadActorKeys).toEqual(['lead-a', 'lead-b'])
    expect(leadOfActor(policy, 'deputy-a')).toBe('lead-a')
    expect(leadOfActor(policy, 'lead-a')).toBeUndefined()
    expect(policy.isWritable('chief')).toBe(true)
    expect(actorTitleOf(roster, 'deputy-a', 'zh-CN')).toBe('小甲')
    expect(actorTitleOf(roster, 'chief', 'en-US')).toBe('Chief')
    expect(actorTitleOf(roster, 'nobody', 'zh-CN')).toBe('')
  })
})

describe('壳层卡片行判据', () => {
  it('动作与对象：头行去重、对象占位不算', () => {
    expect(cardHeadOf({ roleTitle: '甲 · 场所A', action: '研判' })).toBe('甲 · 场所A · 研判')
    expect(cardHeadOf({ roleTitle: '甲 · 场所A', action: '' })).toBe('甲 · 场所A')
    expect(cardSubjectOf({ object: '甲 · 场所A · 事件', roleTitle: '甲 · 场所A', unavailable: ['对象未提供'] })).toBe('事件')
    expect(cardSubjectOf({ object: '对象未提供', unavailable: ['对象未提供'] })).toBe('')
  })

  it('同一 workKey 只留 seq 最大；失败原因完整、对象可压', () => {
    const items = [
      { workKey: 'w:1', seq: 1 },
      { workKey: 'w:1', seq: 3 },
      { workKey: 'w:2', seq: 2 }
    ]
    expect(latestPerWorkKey(items).map((item) => item.seq)).toEqual([3, 2])
    expect(hallSecondLineOf({ object: '很长的对象'.repeat(30), reason: '失败原因' })).toMatchObject({ objectClipped: true, reason: '失败原因' })
    expect(hallSecondLineOf({ object: '对象', reason: '' })).toEqual({ object: '对象', objectClipped: false, reason: '' })
    expect(failedReasonLineOf({ status: 'succeeded', summary: '完成', unrecordedText: '未记录原因' })).toBe('')
    expect(failedReasonLineOf({ status: 'failed', payload: { detail: '原因在这。第二句' }, unrecordedText: '未记录原因' })).toBe('原因在这')
    expect(failedReasonLineOf({ status: 'refused', payload: {}, summary: '拒绝写', unrecordedText: '未记录原因' })).toBe('拒绝写')
    expect(failedReasonLineOf({ status: 'failed', payload: { detail: 'create-room-refused' }, summary: '', unrecordedText: '未记录原因' })).toBe('未记录原因')
    // 2026-12-20：已跳过 / 已中止（事件过时效）行也要带原因；不拿业务 summary 当原因，没有就不编。
    expect(failedReasonLineOf({ status: 'skipped', payload: { detail: '第一问权重评分有效但低于进列表门槛，按规则没有继续解读。' }, unrecordedText: '未记录原因' }))
      .toBe('第一问权重评分有效但低于进列表门槛，按规则没有继续解读')
    expect(failedReasonLineOf({ status: 'stopped', payload: { detail: '事件已过时效，按规则不解读、也不推送。' }, unrecordedText: '未记录原因' }))
      .toBe('事件已过时效，按规则不解读、也不推送')
    expect(failedReasonLineOf({ status: 'stopped', payload: {}, summary: '这是业务摘要', unrecordedText: '未记录原因' })).toBe('')
  })

  it('活动条：真实执行者名 + 步骤词；停住给停住句；认不出角色用中性词不印 slug', () => {
    expect(
      activityLineOf({
        actorKey: 'deputy-a',
        roleTitle: '小甲',
        step: 'analyzing',
        stalled: false,
        stalledText: '停住了',
        actorUnknown: '未知角色',
        stepTextOf: (step) => (step === 'analyzing' ? '分析中' : '')
      })
    ).toBe('小甲 · 分析中')
    expect(
      activityLineOf({
        actorKey: 'x',
        roleTitle: '',
        step: 'analyzing',
        stalled: false,
        stalledText: '停住了',
        actorUnknown: '未知角色',
        stepTextOf: () => ''
      })
    ).toBe('未知角色')
  })
})

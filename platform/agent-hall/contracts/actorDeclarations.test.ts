/**
 * actor 声明注册表（机制）的判据。
 *
 * 两条最容易做错的：
 *  - 没登记的 actor 被拒写 → 小弟又写不进（可写性归名册，不归声明）；
 *  - 同一 actorKey 注册两份 → 谁赢都是偶然，必须在装配期就炸。
 */
import { beforeEach, describe, expect, it } from 'vitest'

import {
  DEFAULT_WORK_LOG_ACTOR_DECLARATION,
  actorDeclarationOf,
  allActorDeclarations,
  registerActorDeclarations,
  renderableDeclarationOf,
  resetActorDeclarationsForTests
} from './actorDeclarations'
import type { WorkLogActorDeclaration } from './workLog'

const text = 'x'

function declaration(actorKey: string, overrides: Partial<WorkLogActorDeclaration> = {}): WorkLogActorDeclaration {
  return {
    actorKey,
    enabled: true,
    payloadSchemaVersion: 1,
    payload: { fields: [{ name: 'readings', records: text, whenMissing: 'empty' }] },
    writePoints: ['W1'],
    eventKinds: ['ai-action'],
    titleKeys: ['title.key'],
    detailRef: ['run'],
    explicitlyExcluded: '不记原文',
    ...overrides
  }
}

beforeEach(() => {
  resetActorDeclarationsForTests()
})

describe('actor 声明注册表', () => {
  it('注册后能按 actorKey 取回，也能列全（读侧投影用）', () => {
    registerActorDeclarations([declaration('a'), declaration('b')])
    expect(actorDeclarationOf('a')?.actorKey).toBe('a')
    expect(allActorDeclarations().map((entry) => entry.actorKey)).toEqual(['a', 'b', 'chief', 'channel-bot'])
  })

  it('固定角色声明由平台自动登记（无需产品装配期注册），重复注册仍炸', () => {
    expect(actorDeclarationOf('chief')?.titleKeys).toContain('workLog.hall.chiefDispatch')
    expect(actorDeclarationOf('channel-bot')?.titleKeys).toContain('workLog.hall.channelReply')
    expect(actorDeclarationOf('channel-bot')?.payload.fields.map((field) => field.name))
      .toEqual(['detail', 'reason'])
    expect(allActorDeclarations().map((entry) => entry.actorKey)).toEqual(['chief', 'channel-bot'])
    expect(() => registerActorDeclarations([declaration('chief')])).toThrow(/duplicate actor declaration/u)
  })

  it('没声明的 actor 不拒写：给缺省声明，读侧走缺省渲染（不猜字段）', () => {
    registerActorDeclarations([declaration('a')])
    expect(actorDeclarationOf('never-registered')).toBeUndefined()
    const fallback = renderableDeclarationOf('never-registered')
    expect(fallback.actorKey).toBe('never-registered')
    expect(fallback).toMatchObject({
      enabled: true,
      payloadSchemaVersion: DEFAULT_WORK_LOG_ACTOR_DECLARATION.payloadSchemaVersion,
      payload: { fields: [] },
      titleKeys: []
    })
    // 缺省声明不许编字段说明。
    expect(fallback.payload.fields).toEqual([])
  })

  it('同一个 actorKey 注册两次是装配错误（谁赢都是偶然）', () => {
    registerActorDeclarations([declaration('a')])
    expect(() => registerActorDeclarations([declaration('a')])).toThrow(/duplicate actor declaration/u)
    // 一批内部重复同样要炸。
    resetActorDeclarationsForTests()
    expect(() => registerActorDeclarations([declaration('b'), declaration('b')])).toThrow(/duplicate/u)
  })

  it('actorKey 为空直接拒（空键会让投影与日志都对不上人）', () => {
    expect(() => registerActorDeclarations([declaration('  ')])).toThrow(/non-empty actorKey/u)
  })
})

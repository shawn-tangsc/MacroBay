/**
 * B2b 平台详情注册表（§9.8.2）：overrides 永远优先、注册顺序不影响结果、kind 取所属主代理人。
 */
import { beforeEach, describe, expect, it } from 'vitest'

import {
  hallDetailKindOf,
  hallDetailLayerOf,
  listHallDetailKinds,
  registerHallDetailContent,
  registerHallDetailDefault,
  resetHallDetailContentsForTest,
  resolveHallDetailContent,
  resolveHallDetailDefault
} from './detailRegistry'
import type { HallDetailView } from './detailRegistry'

const renderer = (tag: string) => () => tag as never
const noopDetail: HallDetailView = { workKey: 'w', items: [], bodyState: 'ok' }

beforeEach(() => resetHallDetailContentsForTest())

describe('hallDetailRegistry', () => {
  it('overrides 永远优先，注册顺序反过来结果不变', () => {
    registerHallDetailDefault('lead-a', renderer('default'))
    registerHallDetailContent('lead-a', renderer('content'))
    expect(resolveHallDetailContent('lead-a')).toBeDefined()
    expect(resolveHallDetailContent('lead-a')!(noopDetail, (key) => key)).toBe('content')
    expect(resolveHallDetailDefault('lead-a')!(noopDetail, (key) => key)).toBe('default')
    expect(hallDetailLayerOf('lead-a')).toBe('override')

    resetHallDetailContentsForTest()
    registerHallDetailContent('lead-a', renderer('content'))
    registerHallDetailDefault('lead-a', renderer('default'))
    expect(resolveHallDetailContent('lead-a')!(noopDetail, (key) => key)).toBe('content')
  })

  it('没有注册就是空槽（resolve 返回 undefined，不造占位）', () => {
    expect(resolveHallDetailContent('unknown-kind')).toBeUndefined()
    expect(hallDetailLayerOf('unknown-kind')).toBe('none')
  })

  it('kind 取所属主代理人（小弟写的行开主人页），查不到才退回原键', () => {
    const leadOf = (actorKey: string) => (actorKey === 'deputy-a' ? 'lead-a' : undefined)
    expect(hallDetailKindOf('deputy-a', leadOf)).toBe('lead-a')
    expect(hallDetailKindOf('lead-a', leadOf)).toBe('lead-a')
    expect(hallDetailKindOf(undefined, leadOf)).toBe('unknown')
  })

  it('空 kind 直接抛；list 返回两张表并集', () => {
    expect(() => registerHallDetailDefault('  ', renderer('x'))).toThrow(/kind-required/u)
    expect(() => registerHallDetailContent('', renderer('x'))).toThrow(/kind-required/u)
    registerHallDetailDefault('b', renderer('b'))
    registerHallDetailContent('a', renderer('a'))
    expect(listHallDetailKinds()).toEqual(['a', 'b'])
  })
})

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { deliveryStateKeyOf } from './postGenerationStatus'

const here = dirname(fileURLToPath(import.meta.url))

describe('投递状态 state+reason 的唯一映射', () => {
  it('按 state 与 reason 查表，不改写入值', () => {
    expect(deliveryStateKeyOf(undefined)).toBeUndefined()
    expect(deliveryStateKeyOf({})).toBeUndefined()
    expect(deliveryStateKeyOf({ state: 'sent' })).toBe('sent')
    expect(deliveryStateKeyOf({ state: 'failed', reason: 'channel-down' })).toBe('failed')
    expect(deliveryStateKeyOf({ state: 'unconfirmed' })).toBe('unconfirmed')
    expect(deliveryStateKeyOf({ state: 'no-channel' })).toBe('nochannel')
    expect(deliveryStateKeyOf({ state: 'none', reason: 'awaiting-send' })).toBe('awaitingSend')
    expect(deliveryStateKeyOf({ state: 'none', reason: 'no-channel' })).toBe('nochannel')
    expect(deliveryStateKeyOf({ state: 'none', reason: 'no-draft' })).toBe('none')
    expect(deliveryStateKeyOf({ state: 'none' })).toBe('none')
    expect(deliveryStateKeyOf({ state: 'none', reason: 'other' })).toBe('none')
    expect(deliveryStateKeyOf({ state: 'unknown' })).toBeUndefined()
  })

  it('状态条与 ⑨ 发布组手机行共用同一映射入口', () => {
    const content = readFileSync(resolve(here, 'PostGenerationDetailContent.tsx'), 'utf8')
    expect(content).toContain('deliveryStateKeyOf(')
    expect(content).toContain('deliveryStateTextOf(')
    expect(content).not.toContain("state === 'no-channel' || state === 'none'")
  })
})

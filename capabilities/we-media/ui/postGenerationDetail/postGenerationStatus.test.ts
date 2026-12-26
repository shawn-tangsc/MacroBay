import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { deliveryStateKeyOf, phonePushDisplayOf } from './postGenerationStatus'

const here = dirname(fileURLToPath(import.meta.url))

describe('成稿推送显示的唯一映射（readyPush 优先，旧 delivery 兜底）', () => {
  it('readyPush 优先于 delivery；旧 delivery 按旧值兜底；confirm 不作手机推送', () => {
    expect(phonePushDisplayOf({})).toEqual({ at: '', reason: '', confirmed: false })
    expect(phonePushDisplayOf({
      delivery: { state: 'none', reason: 'awaiting-send', channel: 'phone', at: null },
      readyPush: { state: 'sent', channel: 'phone', at: '2026-12-26T00:01:00.000Z' }
    })).toMatchObject({ key: 'sent', at: '2026-12-26T00:01:00.000Z', confirmed: false })
    expect(phonePushDisplayOf({ readyPush: { state: 'failed', at: '2026-12-26T00:01:00.000Z', reason: 'channel-down' } }))
      .toMatchObject({ key: 'failed', at: '2026-12-26T00:01:00.000Z', reason: 'channel-down', confirmed: false })
    expect(phonePushDisplayOf({ readyPush: { state: 'no-channel', at: '2026-12-26T00:01:00.000Z' } }))
      .toMatchObject({ key: 'nochannel', confirmed: false })
    expect(phonePushDisplayOf({ readyPush: { state: 'unconfirmed', at: '2026-12-26T00:01:00.000Z' } }))
      .toMatchObject({ key: 'unconfirmed', confirmed: false })

    expect(phonePushDisplayOf({ delivery: { state: 'sent', channel: 'phone', at: '2026-12-26T00:00:00.000Z' } }))
      .toMatchObject({ key: 'sent', at: '2026-12-26T00:00:00.000Z', confirmed: false })
    expect(phonePushDisplayOf({ delivery: { state: 'failed', reason: 'channel-down' } }))
      .toMatchObject({ key: 'failed', reason: 'channel-down', confirmed: false })
    expect(phonePushDisplayOf({ delivery: { state: 'unconfirmed' } })).toMatchObject({ key: 'unconfirmed' })
    expect(phonePushDisplayOf({ delivery: { state: 'no-channel' } })).toMatchObject({ key: 'nochannel' })
    expect(phonePushDisplayOf({ delivery: { state: 'none', reason: 'no-channel' } })).toMatchObject({ key: 'nochannel' })
    expect(phonePushDisplayOf({ delivery: { state: 'none', reason: 'awaiting-send' } })).toMatchObject({ key: 'none' })
    expect(phonePushDisplayOf({ delivery: { state: 'none', reason: 'no-draft' } })).toMatchObject({ key: 'none' })
    expect(phonePushDisplayOf({ delivery: { state: 'none' } })).toMatchObject({ key: 'none' })
    expect(phonePushDisplayOf({ delivery: { state: 'unknown' } })).toMatchObject({ at: '', reason: '', confirmed: false })

    expect(phonePushDisplayOf({
      delivery: { state: 'sent', channel: 'confirm', at: '2026-12-26T00:02:00.000Z', reason: 'user-confirmed-send' },
      readyPush: { state: 'sent', channel: 'phone', at: '2026-12-26T00:01:00.000Z' }
    })).toMatchObject({ key: 'sent', at: '2026-12-26T00:01:00.000Z', confirmed: true })
    const confirmedOnly = phonePushDisplayOf({
      delivery: { state: 'sent', channel: 'confirm', at: '2026-12-26T00:02:00.000Z', reason: 'user-confirmed-send' }
    })
    expect(confirmedOnly.key).toBeUndefined()
    expect(confirmedOnly.confirmed).toBe(true)
    expect(deliveryStateKeyOf({ delivery: { state: 'none', reason: 'awaiting-send' } })).toBe('none')
    expect(deliveryStateKeyOf({ readyPush: { state: 'sent' }, delivery: { state: 'failed' } })).toBe('sent')
  })

  it('状态条与 ⑨ 发布组手机行共用同一映射入口', () => {
    const content = readFileSync(resolve(here, 'PostGenerationDetailContent.tsx'), 'utf8')
    const status = readFileSync(resolve(here, 'postGenerationStatus.ts'), 'utf8')
    expect(content).toContain('phonePushDisplayOf(')
    expect(status).toContain('phonePushDisplayOf(')
    expect(content).not.toContain("state === 'no-channel' || state === 'none'")
  })
})

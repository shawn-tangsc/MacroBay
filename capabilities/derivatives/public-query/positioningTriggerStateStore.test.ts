import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { createPositioningTriggerStateStore } from './positioningTriggerStateStore'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('戌狗状态签名文件持久化', () => {
  it('emitted 与 seen 分字段落盘、互不覆盖，重开 store 读回同值', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mi-positioning-gate-'))
    dirs.push(dir)
    const path = join(dir, 'positioning-trigger-state.json')
    const store = createPositioningTriggerStateStore(path)
    await store.updateEmitted(current => ({ next: { ...current, 'liq-band-near|BTC': 'btc-sig-1' }, result: true }))
    await store.updateSeen(current => ({ next: { ...current, 'liq-band-near|BTC': 'btc-sig-1' }, result: true }))
    await store.updateEmitted(current => ({ next: { ...current, 'new-long|ETH': 'eth-sig-2' }, result: true }))
    await store.updateAttention(current => ({ next: { ...current, 'liq-band-near|BTC': 'strict' }, result: true }))
    await store.updateCross(current => ({ next: { ...current, 'positioning-reading-cross|BTC': '{"lastPushAt":1798166700000}' }, result: true }))

    const raw = JSON.parse(readFileSync(path, 'utf8')) as {
      emitted?: Record<string, string>; seen?: Record<string, string>; attention?: Record<string, string>
      cross?: Record<string, string>
    }
    expect(raw.emitted).toEqual({ 'liq-band-near|BTC': 'btc-sig-1', 'new-long|ETH': 'eth-sig-2' })
    expect(raw.seen).toEqual({ 'liq-band-near|BTC': 'btc-sig-1' })
    expect(raw.attention).toEqual({ 'liq-band-near|BTC': 'strict' })
    expect(raw.cross).toEqual({ 'positioning-reading-cross|BTC': '{"lastPushAt":1798166700000}' })

    const reopened = createPositioningTriggerStateStore(path)
    const emitted = await reopened.updateEmitted(current => ({ next: current, result: { ...current } }))
    const seen = await reopened.updateSeen(current => ({ next: current, result: { ...current } }))
    const attention = await reopened.updateAttention(current => ({ next: current, result: { ...current } }))
    const cross = await reopened.updateCross(current => ({ next: current, result: { ...current } }))
    expect(emitted['liq-band-near|BTC']).toBe('btc-sig-1')
    expect(seen['liq-band-near|BTC']).toBe('btc-sig-1')
    expect(attention['liq-band-near|BTC']).toBe('strict')
    expect(cross['positioning-reading-cross|BTC']).toBe('{"lastPushAt":1798166700000}')
  })
})

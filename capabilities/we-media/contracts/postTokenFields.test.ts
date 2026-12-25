import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'

import { setDshProcessAccess } from '@platform/ai/agent/capabilities/runtime'
import { terminalTokenFieldsOf } from './postTokenFields'

const temps: string[] = []
afterEach(() => { temps.length = 0 })

function writeSession(home: string, sessionId: string, events: readonly unknown[]): void {
  const dir = join(home, 'sessions', 'ws', sessionId)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'session.v4.jsonl.zstd'), Buffer.concat(events.map((event) => zstdCompressSync(Buffer.from(`${JSON.stringify(event)}\n`)))))
}
function homeWith(events: readonly unknown[]): string {
  const home = mkdtempSync(join(tmpdir(), 'post-tokens-'))
  temps.push(home)
  mkdirSync(join(home, 'bot'), { recursive: true })
  writeFileSync(join(home, 'bot', 'state.json'), JSON.stringify({
    rooms: { 'room-1': { id: 'room-1', sessions: { 'session-bot-a': 'sess-a' } } }
  }))
  writeSession(home, 'sess-a', events)
  setDshProcessAccess({ start: async () => ({ state: 'ready', url: 'http://127.0.0.1:1/?token=x' }) as never, dshHome: home, fetchImpl: fetch })
  return home
}
const answer = (usage: Record<string, unknown>, time?: number) => ({
  type: 'assistant/message',
  ...(time === undefined ? {} : { time }),
  data: { turn: 1, step: 1, usage }
})
const steps = [{ index: 0, actor: '巳蛇', at: '2026-12-26T00:00:10.000Z' }]

describe('payload.tokens 明细（§9.36.7）', () => {
  it('byMember 用名册映射归一，认不出的 botId 归 other，不露内部 id', () => {
    homeWith([answer({ inputTokens: 10, outputTokens: 2 }, Date.parse('2026-12-26T00:00:05.000Z'))])
    const fields = terminalTokenFieldsOf('room-1', steps)
    const tokens = fields.tokens as Record<string, unknown>
    expect(tokens.byMember).toEqual({ other: { input: 10, output: 2, calls: 1 } })
    expect(JSON.stringify(tokens)).not.toContain('session-bot-a')
    expect(tokens.stepsComplete).toBe(true)
  })

  it('有事件缺 event.time → stepsComplete:false + stepsReason events-untimed，不补 0', () => {
    homeWith([
      answer({ inputTokens: 10, outputTokens: 2 }, Date.parse('2026-12-26T00:00:05.000Z')),
      answer({ inputTokens: 7, outputTokens: 1 })
    ])
    const tokens = terminalTokenFieldsOf('room-1', steps).tokens as Record<string, unknown>
    expect(tokens.calls).toBe(2)
    expect(tokens.input).toBe(17)
    expect(tokens.stepsComplete).toBe(false)
    expect(tokens.stepsReason).toBe('events-untimed')
    // 只切了带时间的那一条进 steps；合计仍如实给整单。
    expect((tokens.steps as readonly { calls: number }[])[0]?.calls).toBe(1)
  })
})

import { describe, expect, it } from 'vitest'

import { appendStdoutTail, parseAddressLine } from './bypassEmbedAddressLine.ts'

describe('子进程地址行', () => {
  it('地址行被拆成两块到达也能取到端口', () => {
    const tail = appendStdoutTail('', 'dsh web: http://127.0.0.1:')
    expect(parseAddressLine(tail)).toBeNull()
    const full = appendStdoutTail(tail, '5040/?x=1\n')
    expect(parseAddressLine(full)).toEqual({ url: 'http://127.0.0.1:5040/?x=1', port: 5040 })
  })

  it('脏输出不干扰：前面几行日志照常跳过', () => {
    const tail = appendStdoutTail('booting...\nlistening on loopback\n', 'dsh web: http://127.0.0.1:5051/\n')
    expect(parseAddressLine(tail)?.port).toBe(5051)
  })

  it('端点不可解析 → port 0（调用方据此给 address-unparsable，不是继续等）', () => {
    expect(parseAddressLine('dsh web: https://example.com/\n')).toEqual({ url: 'https://example.com/', port: 0 })
  })

  it('尾巴有界：长跑的 stdout 不攒内存', () => {
    const tail = appendStdoutTail('x'.repeat(4_000), 'y'.repeat(600))
    expect(tail.length).toBe(1_024)
    expect(tail.endsWith('y')).toBe(true)
  })
})

import { describe, expect, it } from 'vitest'

import { makeAsk, makeAskOther, makeAskWithStatus } from './askBotCrossAsk.ts'

/**
 * `ask_bot` 的跨 bot 问话与终态（2026-12-11）。
 *
 * 守三件：① 只许一层（被叫起来的再叫别人 → `nested-ask-bot`）；② 终态分离
 * （超时／失败／回空／正常各归各的）；③ 旧 `ask` 的外形不变（失败仍回空串、只多一行原因回调）。
 */
describe('ask_bot 跨 bot 与终态', () => {
  it('只许一层：depth>=1 直接拒，不再往下叫', async () => {
    let called = 0
    const askOther = makeAskOther({
      depth: 1,
      run: async () => {
        called += 1
        return { ok: true as const, text: '不应到达' }
      }
    })
    await expect(askOther({ botName: '青鳞 · 快讯', goal: '写四段' })).resolves.toEqual({
      ok: false,
      code: 'nested-ask-bot'
    })
    expect(called).toBe(0)
  })

  it('一层之内正常派：拿回文本与 ok 终态；目标错则原样带码', async () => {
    const askOther = makeAskOther({
      depth: 0,
      run: async (goal) => (goal.botName === '青鳞 · 快讯'
        ? { ok: true as const, text: '事实段' }
        : { ok: false as const, failure: { code: 'bot-not-found' as const, text: '' } })
    })
    await expect(askOther({ botName: '青鳞 · 快讯', goal: '写四段' }))
      .resolves.toEqual({ ok: true, text: '事实段', status: 'ok' })
    await expect(askOther({ botName: '不存在', goal: '写四段' }))
      .resolves.toEqual({ ok: false, code: 'bot-not-found' })
  })

  it('终态分离：正常／回空／超时／其它失败，四种分开', async () => {
    const cases = [
      [{ ok: true as const, text: '有内容' }, 'ok'],
      [{ ok: true as const, text: '   ' }, 'empty'],
      [{ ok: false as const, code: 'timeout' as const }, 'timeout'],
      [{ ok: false as const, code: 'invoke-failed' as const }, 'failed']
    ] as const
    for (const [result, expected] of cases) {
      const askWithStatus = makeAskWithStatus(async () => result)
      const outcome = await askWithStatus('问一句')
      expect(outcome.status, JSON.stringify(result)).toBe(expected)
    }
  })

  it('撞配额先等一个窗口再重试一次：第二次成功 → ok，且记一行 quota-wait', async () => {
    const waits: Array<{ waitMs: number; attempt: number; target: string }> = []
    let calls = 0
    const askOther = makeAskOther({
      depth: 0,
      quotaWaitMs: 1,
      onQuotaWait: (fields) => waits.push({ ...fields }),
      run: async () => {
        calls += 1
        return calls === 1
          ? { ok: false as const, failure: { code: 'quota-exceeded' as const, text: '' } }
          : { ok: true as const, text: '稿子' }
      }
    })
    await expect(askOther({ botName: '小道童一卦', goal: '等稿' })).resolves.toEqual({ ok: true, text: '稿子', status: 'ok' })
    // 只重试一次：一共两次调用。
    expect(calls).toBe(2)
    expect(waits).toEqual([{ waitMs: 1, attempt: 1, target: '小道童一卦' }])
  })

  it('配额两次都撞：如实回 quota-exceeded，不静默吞、也不无限重试', async () => {
    let calls = 0
    const askOther = makeAskOther({
      depth: 0,
      quotaWaitMs: 1,
      run: async () => { calls += 1; return { ok: false as const, failure: { code: 'quota-exceeded' as const, text: '' } } }
    })
    await expect(askOther({ botName: '小道童一卦', goal: '等稿' })).resolves.toEqual({ ok: false, code: 'quota-exceeded' })
    expect(calls).toBe(2)
  })

  it('非配额失败不等待、不重试（只有配额才等窗口）', async () => {
    let calls = 0
    const askOther = makeAskOther({
      depth: 0,
      quotaWaitMs: 1,
      run: async () => { calls += 1; return { ok: false as const, failure: { code: 'timeout' as const, text: '' } } }
    })
    await expect(askOther({ botName: '小道童一卦', goal: '等稿' })).resolves.toEqual({ ok: false, code: 'timeout' })
    expect(calls).toBe(1)
  })

  it('旧 ask 外形不变：成功回文本、失败回空串并只回调一次原因', async () => {
    const codes: string[] = []
    const ok = makeAsk(async () => ({ ok: true as const, text: '正文' }), (code) => codes.push(code))
    await expect(ok('问')).resolves.toBe('正文')
    expect(codes).toEqual([])

    const failed = makeAsk(async () => ({ ok: false as const, code: 'timeout' as const }), (code) => codes.push(code))
    await expect(failed('问')).resolves.toBe('')
    expect(codes).toEqual(['timeout'])
  })
})

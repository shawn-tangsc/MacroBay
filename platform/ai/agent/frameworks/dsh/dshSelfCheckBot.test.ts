import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { ensureSelfCheckBot, findBotIdByName, hideSelfCheckBot, runDailySelfCheck, shouldRunSelfCheckToday, SELF_CHECK_BOT_NAME } from './dshSelfCheckBot'

/**
 * 自检探针「发到哪、多久一次」（用户 2026-12-07）：
 *  - 只发进专用 bot「自检·系统」，绝不进用户正在聊的卯兔会话；
 *  - 同一自然日最多一次（跨进程持久），dev 反复重启不再刷「在吗」。
 */

function dshHomeWith(bots: Array<{ id: string; name: string; hidden?: boolean }>): string {
  const home = mkdtempSync(join(tmpdir(), 'mb-selfcheck-'))
  mkdirSync(join(home, 'bot'), { recursive: true })
  writeFileSync(
    join(home, 'bot', 'state.json'),
    JSON.stringify({ bots: Object.fromEntries(bots.map((bot) => [bot.id, bot])) }),
    'utf8'
  )
  return home
}

describe('专用自检 bot：按名字幂等', () => {
  it('已存在 → 直接返回它的 id，不发请求', async () => {
    const home = dshHomeWith([{ id: 'session-selfcheck', name: SELF_CHECK_BOT_NAME }])
    let called = 0
    const result = await ensureSelfCheckBot({ dshHome: home, post: async () => { called += 1; return null } })
    expect(result).toEqual({ ok: true, botId: 'session-selfcheck', created: false })
    expect(called).toBe(0)
  })

  it('不存在 → create-bot 建一只，名字固定、说明写明只回「在」', async () => {
    const home = dshHomeWith([])
    const payloads: Array<Record<string, unknown>> = []
    const result = await ensureSelfCheckBot({
      dshHome: home,
      post: async (endpoint, payload) => {
        expect(endpoint).toBe('create-bot')
        payloads.push(payload)
        return new Response(JSON.stringify({ ok: true, value: { id: 'session-selfcheck-new' } }), { status: 200 })
      }
    })
    expect(result).toEqual({ ok: true, botId: 'session-selfcheck-new', created: true })
    expect(payloads[0]?.name).toBe(SELF_CHECK_BOT_NAME)
    expect(String(payloads[0]?.instructions)).toContain('只回「在」')
  })

  it('create 失败 → 带服务端原文，不静默', async () => {
    const home = dshHomeWith([])
    const result = await ensureSelfCheckBot({
      dshHome: home,
      post: async () => new Response(JSON.stringify({ ok: false, error: { message: 'A Bot named 自检·系统 already exists' } }), { status: 200 })
    })
    expect(result).toMatchObject({ ok: false })
    if (!result.ok) expect(result.detail).toContain('already exists')
  })

  it('按名字找 id：名字不同不误伤', () => {
    const home = dshHomeWith([{ id: 'session-rabbit', name: '卯兔' }])
    expect(findBotIdByName(home, '卯兔')).toBe('session-rabbit')
    expect(findBotIdByName(home, SELF_CHECK_BOT_NAME)).toBeUndefined()
  })
})

describe('每天最多一次', () => {
  it('当天第一次 true，第二次 false；换一天又 true', () => {
    const root = mkdtempSync(join(tmpdir(), 'mb-selfcheck-root-'))
    const day1 = Date.parse('2026-12-07T10:00:00Z')
    expect(shouldRunSelfCheckToday({ root, now: () => day1 })).toBe(true)
    expect(shouldRunSelfCheckToday({ root, now: () => day1 + 3_600_000 })).toBe(false)
    const day2 = Date.parse('2026-12-08T00:30:00Z')
    expect(shouldRunSelfCheckToday({ root, now: () => day2 })).toBe(true)
  })

  it('自检探针也是智能体任务：invoke 前先换一段干净 part（同一只自检 bot）', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mb-selfcheck-root-'))
    const dshHome = dshHomeWith([{ id: 'session-selfcheck', name: SELF_CHECK_BOT_NAME }])
    const events: string[] = []
    const fresh = vi.fn(async (input: { botId: string }) => {
      events.push(`fresh:${input.botId}`)
      return { state: 'started' as const, sessionId: 'session-fresh' }
    })
    const invoke = vi.fn(async (payload: { botId: string }) => {
      events.push(`invoke:${payload.botId}`)
      return { outcome: { state: 'completed', text: '在' }, mode: 'terminal' as const, fieldNames: [], runId: payload.botId }
    })
    await runDailySelfCheck({
      root,
      dshHome,
      startProcess: async () => ({ status: 'ready', url: 'http://127.0.0.1:1/?token=x' }),
      fetchImpl: vi.fn(async () => new Response('ok', { status: 200 })) as unknown as typeof fetch,
      createPort: () => ({ startFreshPart: fresh, invoke }),
      log: () => undefined
    })
    expect(fresh).toHaveBeenCalledTimes(1)
    expect(events).toEqual(['fresh:session-selfcheck', 'invoke:session-selfcheck'])
  })
})

describe('装配守卫：探针不许再发进卯兔', () => {
  it('composition 只点火，探针目标在模块里：用专用 bot + 日闸，源码里不再出现 botId: \'zodiac-rabbit\'', () => {
    // 组合根在 Electron 宿主层（不随 DSH 框架搬），按仓库根定位，不靠搬家后的相对层级猜。
    const composition = readFileSync(join(process.cwd(), 'platform', 'desktop', 'main', 'composition', 'dshComposition.ts'), 'utf8')
    const module = readFileSync(join(__dirname, 'dshSelfCheckBot.ts'), 'utf8')
    // 组合根只负责点火（接线不长在受保护接缝里）
    expect(composition).toContain('runDailySelfCheck')
    expect(composition).not.toContain("botId: 'zodiac-rabbit'")
    // 日闸与专用 bot 在模块里
    expect(module).toContain('shouldRunSelfCheckToday')
    expect(module).toContain('ensureSelfCheckBot')
    expect(module).toContain("SELF_CHECK_BOT_NAME = '自检·系统'")
  })
})

describe('「自检·系统」默认藏在侧栏外（用户 2026-12-13）', () => {
  it('已经藏着 → 一条请求都不发', async () => {
    const home = dshHomeWith([{ id: 'session-selfcheck', name: SELF_CHECK_BOT_NAME, hidden: true }])
    const calls: string[] = []
    const result = await hideSelfCheckBot({
      dshHome: home,
      post: async (endpoint) => { calls.push(endpoint); return null }
    })
    expect(result).toEqual({ found: true, changed: false })
    expect(calls).toEqual([])
  })

  it('还没藏 → 用 DSH 自己的侧栏标记 set-flags 藏起来', async () => {
    const home = dshHomeWith([{ id: 'session-selfcheck', name: SELF_CHECK_BOT_NAME }])
    const calls: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const result = await hideSelfCheckBot({
      dshHome: home,
      post: async (endpoint, payload) => {
        calls.push({ endpoint, payload })
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
    })
    expect(result).toEqual({ found: true, changed: true })
    expect(calls).toEqual([{ endpoint: 'set-flags', payload: { id: 'session-selfcheck', hidden: true } }])
  })

  it('存档里还没有这一只 → 什么都不发（它会在第一次自检时被建出来）', async () => {
    const home = dshHomeWith([])
    const calls: string[] = []
    const result = await hideSelfCheckBot({ dshHome: home, post: async (endpoint) => { calls.push(endpoint); return null } })
    expect(result).toEqual({ found: false, changed: false })
    expect(calls).toEqual([])
  })

  it('藏失败要带具名原因，不静默', async () => {
    const home = dshHomeWith([{ id: 'session-selfcheck', name: SELF_CHECK_BOT_NAME }])
    const result = await hideSelfCheckBot({
      dshHome: home,
      post: async () => new Response('nope', { status: 403 })
    })
    expect(result).toMatchObject({ found: true, changed: false, failure: 'status 403' })
  })

  it('新建那一步：建完立刻藏（同一轮里不留给下一次启动）', async () => {
    const home = dshHomeWith([])
    const endpoints: string[] = []
    await ensureSelfCheckBot({
      dshHome: home,
      post: async (endpoint) => {
        endpoints.push(endpoint)
        return new Response(JSON.stringify({ ok: true, value: { id: 'session-selfcheck-new' } }), { status: 200 })
      }
    })
    expect(endpoints).toEqual(['create-bot', 'set-flags'])
  })
})

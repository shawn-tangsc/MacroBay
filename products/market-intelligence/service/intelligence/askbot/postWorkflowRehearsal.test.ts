import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { createWorkLogStore } from '../store/workLogStore'
import { createPostWorkflow } from './postWorkflow'
import { GROUP_CREATE_TIMEOUT_MS } from './groupCreate'
import { GROUP_NOTICE } from './publishGroupRequest'

/**
 * 全链路演练（2026-12-12 Chief 定：不再拿用户当测试员）。
 *
 * 一次跑完一条完整的群内发帖链：初判 → 建群（含迟到/超时补问）→ 公告 → 开场 → 候选 →
 * 选 → 写 → 审 → 自己发 → 记账。**今晚踩过的坑都做成场景**，每个场景只断「最后的结局对不对」。
 *
 * 全部 mock，不打真模型、不碰真 IPC；单文件跑完应在几十秒以内。
 */
const title = '量子偷币 21 秒，机器一台都没有'
const NOW = 1_700_000_000_000

type Reply = { ok: true; text: string; status: 'ok' | 'empty' } | { ok: false; code: string }

function rehearsal(createReplies: readonly string[], pollReplies: readonly string[]) {
  const workLog = createWorkLogStore(new DatabaseSync(':memory:'))
  const board = createPublishBoardStore(new DatabaseSync(':memory:'), () => NOW)
  const askedOther: Array<{ goal: string }> = []
  const reported: Array<{ code: string; detail?: string }> = []
  const logged: Array<{ event: string; fields: Record<string, unknown> }> = []
  const warns: string[] = []
  let createStep = 0
  let pollStep = 0
  const ctx = {
    requestKey: 'post-rehearsal-20261212',
    botName: '巳蛇 · 审稿发帖',
    goal: '这条对关心它的人意味着什么',
    materialTitle: title,
    caller: { botId: 's1', sessionId: 's1', dispatchId: 'd1' },
    ask: async () => '能：快讯',
    askOther: async (input: { botName: string; goal: string }): Promise<Reply> => {
      askedOther.push({ goal: input.goal })
      const goal = input.goal
      const baton = batonAnswer(goal)
      if (baton !== undefined) return baton
      if (goal.includes('请建一个群聊')) {
        const reply = createReplies[Math.min(createStep, createReplies.length - 1)] ?? 'GROUP:发稿·演练 04:15'
        createStep += 1
        return { ok: true, text: reply, status: 'ok' }
      }
      if (goal.includes('群建好了吗')) return { ok: true, text: 'GROUP:发稿·演练 04:15', status: 'ok' }
      if (goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
      if (goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
      if (goal.includes('这一单写完了吗') || goal.includes('发出去了吗') || goal.includes('巡检一次')) {
        const reply = pollReplies[Math.min(pollStep, pollReplies.length - 1)] ?? 'WAIT'
        pollStep += 1
        return { ok: true, text: reply, status: 'ok' }
      }
      if (goal.includes('【本单结束】')) return { ok: true, text: '好', status: 'ok' }
      return { ok: true, text: '好', status: 'ok' }
    },
    log: (event: string, fields: Record<string, unknown>) => { logged.push({ event, fields }) },
    deliver: async () => ({ ok: true as const }),
    reportFailure: async (reason: { code: string; detail?: string }) => { reported.push(reason); return { ok: true as const } }
  }
  const run = async (): Promise<void> => {
    const original = console.warn
    console.warn = ((line: string) => { warns.push(String(line)) }) as never
    try {
      await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => NOW, quotaWaitMs: 1 })(ctx as never)
    } finally {
      console.warn = original
    }
  }
  return { run, askedOther, reported, logged, warns }
}

const CARD = 'CARD:ok\nWAIT\nCHAT:\n白鳞 · 交三个候选\n巳蛇 · 选第二条'


/** 逐棒派那几问的回执（2026-12-12：工作流按 白鳞→巳蛇→写手→巳蛇 真调，群只负责展示）。 */
function batonAnswer(goal: string): Reply | undefined {
  if (goal.includes('请你先出候选')) return { ok: true, text: '候选一：一句观点＋论证①②', status: 'ok' }
  if (goal.includes('白鳞交来三个候选')) return { ok: true, text: '选第一个：身份＝持币人，版面＝深度', status: 'ok' }
  if (goal.includes('请写整篇正文')) return { ok: true, text: '<稿>\n正文一段，够长。\n</稿>', status: 'ok' }
  if (goal.includes('你是主编：审这一篇')) return { ok: true, text: '过', status: 'ok' }
  if (goal.includes('主编打了回来')) return { ok: true, text: '<稿>\n正文一段，够长。\n</稿>', status: 'ok' }
  return undefined
}

describe('全链路演练：一单从初判到发出（全部 mock）', () => {
  it('场景1 干净一单：审过 → 已发出 → 记账成功、零投递', async () => {
    const r = rehearsal(['GROUP:发稿·演练 04:15'], [CARD, 'PASS:ok', 'PUBLISHED:ok'])
    await r.run()
    expect(r.reported).toHaveLength(0)
    expect(r.askedOther.some((entry) => entry.goal.includes('请建一个群聊'))).toBe(true)
    expect(r.logged.some((item) => item.fields.step === 'publish-reviewed')).toBe(true)
  })

  it('场景2 建群回执迟到：一次超时 → 补问回 GROUP → 照样往下走', async () => {
    const r = rehearsal([...[''], 'GROUP:发稿·演练 04:15'], ['CARD:ok\nWAIT', 'PUBLISHED:ok'])
    await r.run()
    expect(r.reported).toHaveLength(0)
    expect(GROUP_CREATE_TIMEOUT_MS).toBe(90_000)
  })

  it('场景3 建群补问回 NONE：这单不继续，失败句说清「群没建起来」', async () => {
    const workLog = createWorkLogStore(new DatabaseSync(':memory:'))
    const board = createPublishBoardStore(new DatabaseSync(':memory:'), () => NOW)
    const reported: Array<{ code: string; detail?: string }> = []
    const ctx = {
      requestKey: 'post-rehearsal-none', botName: '巳蛇 · 审稿发帖', goal: 'q', materialTitle: title,
      caller: { botId: 's1', sessionId: 's1', dispatchId: 'd1' }, ask: async () => '能：快讯',
      askOther: async (input: { goal: string }): Promise<Reply> => {
        const baton = batonAnswer(input.goal)
        if (baton !== undefined) return baton
        if (input.goal.includes('请建一个群聊')) return { ok: false, code: 'timeout' }
        if (input.goal.includes('群建好了吗')) return { ok: true, text: 'NONE', status: 'ok' }
        return { ok: true, text: '好', status: 'ok' }
      },
      log: () => undefined, deliver: async () => ({ ok: true as const }),
      reportFailure: async (reason: { code: string; detail?: string }) => { reported.push(reason); return { ok: true as const } }
    }
    await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => NOW, quotaWaitMs: 1 })(ctx as never)
    expect(reported[0]!.detail).toContain('群没建起来')
  })

  it('场景4 空答两轮：不算没动静，后面照样成功', async () => {
    const r = rehearsal(['GROUP:发稿·演练 04:15'], ['', '', 'CARD:ok\nWAIT', 'PUBLISHED:ok'])
    await r.run()
    expect(r.reported).toHaveLength(0)
  })

  it('场景5 回执挤成一行：PASS／PUBLISHED／结论／STATE／CHAT 都认出来，成功', async () => {
    const merged = 'PASS:ok PUBLISHED:ok <结论>完成</结论> STATE: 白鳞=done|巳蛇=done CHAT: 巳蛇 · 发完了'
    const r = rehearsal(['GROUP:发稿·演练 04:15'], ['CARD:ok\nWAIT', merged])
    await r.run()
    expect(r.reported).toHaveLength(0)
  })

  it('场景6 重复交稿：记 duplicate-handoff，仍成功', async () => {
    const dup = 'CARD:ok\nWAIT\nCHAT:\n青鳞 · 正文第一段已交\n青鳞 · 正文第一段已交'
    const r = rehearsal(['GROUP:发稿·演练 04:15'], [dup, 'PUBLISHED:ok'])
    await r.run()
    expect(r.warns.join('\n')).toContain('duplicate-handoff')
    expect(r.reported).toHaveLength(0)
  })

  it('场景7 编辑越位（brief 带内部名）：记 brief-overreach，不拦结果', async () => {
    const r = rehearsal(['GROUP:发稿·演练 04:15'], ['CARD:ok\nWAIT\nCHAT:\n巳蛇 · 出处写申猴 · 重点舆情', 'PUBLISHED:ok'])
    await r.run()
    expect(r.warns.join('\n')).toContain('brief-overreach')
    expect(r.reported).toHaveLength(0)
  })

  it('场景8 群里一直没人动：收口一次、失败句说「群里没有动静」、群里收到【本单结束】', async () => {
    const r = rehearsal(['GROUP:发稿·演练 04:15'], ['CARD:ok\nWAIT'])
    await r.run()
    expect(r.reported).toHaveLength(1)
    expect(r.reported[0]!.detail).toContain('群里没有动静')
    expect(r.askedOther.some((entry) => entry.goal.includes('【本单结束】'))).toBe(true)
  })

  it('场景9 群里报「没发出去」：只记账不中途判死，最后仍走收口', async () => {
    const r = rehearsal(['GROUP:发稿·演练 04:15'], ['CARD:ok\nWAIT', 'PUBLISHFAIL:channel-disabled'])
    await r.run()
    expect(r.warns.join('\n')).toContain('publish-failed-recorded')
    expect(r.reported).toHaveLength(1)
  })

  it('场景10 建群一次就成：不该出现补问；整单不投递（自己发）', async () => {
    const r = rehearsal(['GROUP:发稿·演练 04:15'], [CARD, 'PUBLISHED:ok'])
    await r.run()
    expect(r.askedOther.filter((entry) => entry.goal.includes('群建好了吗'))).toHaveLength(0)
    expect(r.logged.some((item) => item.fields.step === 'deliver')).toBe(false)
  })
})

describe('演练补两条：@ 与配额', () => {
  const runQuota = async () => {
    const workLog = createWorkLogStore(new DatabaseSync(':memory:'))
    const board = createPublishBoardStore(new DatabaseSync(':memory:'), () => NOW)
    const reported: Array<{ code: string; detail?: string }> = []
    let polls = 0
    const ctx = {
      requestKey: 'post-rehearsal-quota', botName: '巳蛇 · 审稿发帖', goal: 'q', materialTitle: title,
      caller: { botId: 's1', sessionId: 's1', dispatchId: 'd1' }, ask: async () => '能：快讯',
      askOther: async (input: { goal: string }): Promise<Reply> => {
        const baton = batonAnswer(input.goal)
        if (baton !== undefined) return baton
        if (input.goal.includes('请建一个群聊')) return { ok: true, text: 'GROUP:发稿·演练 04:15', status: 'ok' }
        if (input.goal.includes('群公告设为')) return { ok: true, text: 'NOTICE:ok 本群只做这一单', status: 'ok' }
        if (input.goal.includes('发一条开场')) return { ok: true, text: 'KICKOFF:ok', status: 'ok' }
        if (input.goal.includes('发出去了吗')) {
          polls += 1
          if (polls === 1) return { ok: false, code: 'quota-exceeded' }
          return { ok: true, text: polls === 2 ? 'CARD:ok\nWAIT' : 'PUBLISHED:ok', status: 'ok' }
        }
        return { ok: true, text: '好', status: 'ok' }
      },
      log: () => undefined, deliver: async () => ({ ok: true as const }),
      reportFailure: async (reason: { code: string; detail?: string }) => { reported.push(reason); return { ok: true as const } }
    }
    await createPostWorkflow({ selfPublish: true, pollIntervalMs: 1, workLog, board, now: () => NOW, quotaWaitMs: 1 })(ctx as never)
    return { reported, polls }
  }

  it('场景11 撞配额一次：等一个窗口重问同一次，不判死，最后仍成功', async () => {
    const { reported, polls } = await runQuota()
    expect(reported).toHaveLength(0)
    expect(polls).toBeGreaterThanOrEqual(3)
  })

  it('场景12 公告只留三样（≤300 字）：完整名清单与写法细则归 persona/技能', () => {
    // 用户 2026-12-12：技能挂上后，公告再写七问/五段/开工卡/名单就是重复烧 token。
    expect(GROUP_NOTICE.length).toBeLessThanOrEqual(300)
    expect(GROUP_NOTICE).toContain('本群只做这一单')
    expect(GROUP_NOTICE).toContain('分工：白鳞出三个候选')
    expect(GROUP_NOTICE).toContain('干完自己那步就停')
    for (const name of ['小道童一卦', '巳蛇 · 新闻编辑部', '白鳞 · 选题']) {
      expect(GROUP_NOTICE).not.toContain(name)
    }
  })
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { CHIEF_NAME } from '@platform/ai/agent/roles/platformRoleNames.ts'
import { stallReportOf, waitingDecisionOf, watchdogActionOf } from './bypassEmbedGroupTaskSettlement.ts'

/**
 * 兜底那句 @ 的人（2026-12-14 真机）：
 * 写死「@小道童」而应用里叫「小道童一卦」→ 谁都没被唤醒，这条兜底从上线起没生效过。
 */
describe('看门狗兜底：@ 的名字必须来自宿主里的完整显示名', () => {
  it('① 超时只报「卡了」+ 上下文，不点谁、不排第几棒（2026-12-14 用户：平台不许乱指挥）', () => {
    const report = stallReportOf({
      roomName: '巳蛇 · 生成帖子 · 某帖 00:12:46',
      nudges: 0,
      maxNudges: 3,
      recent: ['巳蛇 · 新闻编辑部：整单结论（本单结）', '墨鳞 · 深度：标题定稿 10.8 万亿门没开'],
      lastSpeaker: '墨鳞 · 深度',
      lastSaidAt: 0,
      now: 3 * 60_000
    })
    expect(report.kind).toBe('report')
    const text = report.kind === 'report' ? report.text : ''
    expect(text).toContain(`@${CHIEF_NAME}`)
    expect(text).toContain('停住了')
    expect(text).toContain('墨鳞 · 深度')
    expect(text).toContain('3 分钟前')
    expect(text).toContain('最近几条')
    // 平台不下结论：不排棒次、不说谁没交、不 @ 任何成员。
    expect(text).not.toContain('第 3 棒')
    expect(text).not.toContain('还没交')
    expect(text).not.toMatch(/@青鳞|@墨鳞/u)
  })

  it('①b 次数用尽 → 卡住，只写停了多久、不点名谁', () => {
    const report = stallReportOf({ roomName: '某群', nudges: 3, maxNudges: 3, recent: [], lastSpeaker: '', lastSaidAt: 0, now: 5 * 60_000 })
    expect(report.kind).toBe('stuck')
    const detail = report.kind === 'stuck' ? report.detail : ''
    expect(detail).toContain('卡住')
    expect(detail).toContain('5 分钟')
    expect(detail).not.toContain('棒')
  })

  it('② 静默到上限收口：先说为什么（静默多久、这步没交），人放括号里；不以「卡在」开头', () => {
    const decision = waitingDecisionOf({ who: '墨鳞 · 深度', step: '正文', quietMs: 12 * 60_000, stallMs: 10 * 60_000 })
    expect(decision.kind).toBe('close')
    const detail = decision.kind === 'close' ? decision.detail : ''
    expect(detail).toBe('静默 12 分钟没人接着交，正文还没交（等的是 墨鳞 · 深度）')
    expect(detail.startsWith('卡在')).toBe(false)
    expect(detail).not.toContain('第 1 棒')
    // 光标已经走完步骤表（收尾）时不硬套「某步没交」。
    const tail = waitingDecisionOf({ who: '墨鳞 · 深度', step: '收尾', quietMs: 11 * 60_000, stallMs: 10 * 60_000 })
    expect(tail.kind === 'close' ? tail.detail : '').toContain('剩下的没人接着交')
  })

  it('② 源码扫描：运行时与结算两个文件里不出现手写人名（小道童 / 白鳞 / 青鳞 / 巳蛇…）', () => {
    const files = ['bypassEmbedGroupTaskRuntime.ts', 'bypassEmbedGroupTaskSettlement.ts']
    const names = ['小道童', '白鳞', '青鳞', '巳蛇', '申猴']
    for (const file of files) {
      const source = readFileSync(join(__dirname, file), 'utf8')
      for (const name of names) {
        expect(source.includes(name), `${file} 里出现手写人名：${name}`).toBe(false)
      }
    }
  })
})

/**
 * 看门狗（用户 2026-12-14 要求恢复 bd8c19089 那版）：
 * 到点催该交的人 → 催满 3 次在群里 @ 主理人让它接着安排 → 再 3 次才判卡住。
 */
describe('看门狗：先催人，催不动才 @主理人，最后才判卡住', () => {
  const base = { who: '墨鳞 · 观点评论', stepLabel: '正文', lastSaid: '我先看一下素材', maxNudges: 3 }

  it('① 第一次：催这一步该交的人（文案写清在等他这一棒）', () => {
    const action = watchdogActionOf({ ...base, nudges: 0, escalated: false })
    expect(action.kind).toBe('nudge')
    expect(action.nudges).toBe(1)
    expect(action.kind === 'nudge' ? action.text : '').toContain('@墨鳞 · 观点评论')
    expect(action.kind === 'nudge' ? action.text : '').toContain('还在等你这一棒')
  })

  it('② 催到第 3 次没动静 → 在群里 @主理人（CHIEF_NAME），让它去问，不许代做', () => {
    const action = watchdogActionOf({ ...base, nudges: 3, escalated: false })
    expect(action.kind).toBe('escalate')
    const text = action.kind === 'escalate' ? action.text : ''
    expect(text).toContain(`@${CHIEF_NAME}`)
    expect(text).toContain('去问一下 墨鳞 · 观点评论')
    expect(text).toContain('正文')
    expect(text).toContain('别代它做')
    // 名字不许写死成旧的「小道童」三个字。
    expect(text).not.toContain('@小道童 ')
  })

  it('③ 不再有「催满 6 次就判卡住」：12 次仍在循环（每 3 次转一次管理员）', () => {
    // 用户 2026-12-14：「理论上，看门狗是能一直推进下去的」——循环不该有计数上限。
    const kinds: string[] = []
    let nudges = 0
    for (let step = 0; step < 12; step += 1) {
      const action = watchdogActionOf({ ...base, nudges, escalated: false })
      kinds.push(action.kind)
      nudges = action.nudges
      expect(action.kind).not.toBe('stuck')
    }
    // 每第 3 次是转管理员（第 3、6、9 次），其余是催人。
    expect(kinds.filter((kind) => kind === 'escalate')).toHaveLength(3)
    expect(nudges).toBe(12)
  })
})

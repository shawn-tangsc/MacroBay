import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { CHIEF_NAME } from './bypassEmbedDsBotNames'
import { stallReportOf } from './bypassEmbedGroupTaskSettlement'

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

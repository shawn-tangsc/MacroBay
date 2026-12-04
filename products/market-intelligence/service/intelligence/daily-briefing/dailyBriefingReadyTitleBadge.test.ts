import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { analysisConclusionPushBadges } from '../analysis/analysisConclusionPush'
import { readyCopy, failureCopy, timezoneCopy, briefingBadgeTitleLine } from './dailyBriefingNoticeSentences'
import { briefingPushCaption } from './dailyBriefingPublishToPhone'
import { buildBriefingNoticeRequest } from './dailyBriefingNotifier'

/**
 * 「日报已生成」那条推送的标题徽记（用户 2026-12-03）：`🐷 亥猪 · 日报已完成` / `🐷 Pig · Daily brief is ready`。
 *
 * 三条判据，缺一条这功能就会退回「只有一句标题」或者「两处真源」：
 * 1. 标题真的带上徽记，形状与既有推送标题一致（emoji 最前、` · ` 连接、中文干支、英文只动物名）；
 * 2. 徽记的值**只有一处**：这里断言 `readyCopy` 印出来的就是那张表里的值，改表即改这里；
 * 3. 日报这一侧**不许自己写 emoji / 干支**——写第二份就是两个真源。
 */
const moment = { date: '2026-12-03', time: '08:30', locale: 'zh-CN' as const }
const badge = analysisConclusionPushBadges.dailyBriefing

describe('日报已生成：标题带徽记', () => {
  it('中文：emoji 最前、干支名、空格分隔、名字是「每日简报」', () => {
    const entry = readyCopy({ ...moment, locale: 'zh-CN' })['zh-CN']!
    // 用户 2026-12-04 16:45：`🐷 亥猪 每日简报`——名字是本期名字、分隔是空格、不再写「日报已完成」。
    expect(entry.title).toBe(`${badge.emoji} ${badge.zodiac['zh-CN']} 每日简报`)
  })

  it('英文：只写动物名，不带干支音译', () => {
    const entry = readyCopy({ ...moment, locale: 'en-US' })['en-US']!
    expect(entry.title).toBe(`${badge.emoji} ${badge.zodiac['en-US']} Daily brief`)
    // 英文标题里出现「Hai」这类地支音译即错。
    expect(entry.title).not.toMatch(/Hai|Zhu|HaiZhu/i)
  })

  it('徽记值跟着那张表走：表里换成另一只，标题跟着换（不是写死的）', () => {
    // 这里不 mock 表，只断言「标题里的 emoji 与干支逐字等于表里的值」——
    // 有人在日报这边另写一份 🐖 或「猪」就会红。
    const zh = readyCopy({ ...moment, locale: 'zh-CN' })['zh-CN']!.title
    expect(zh.startsWith(`${badge.emoji} ${badge.zodiac['zh-CN']}`)).toBe(true)
  })

  it('失败类与时区无效那两类**不带**徽记（它们不是「日报已生成」）', () => {
    expect(failureCopy({ ...moment, variant: 'not-generated' })['zh-CN']!.title).not.toContain(badge.emoji)
    expect(failureCopy({ ...moment, variant: 'editorial-missing' })['zh-CN']!.title).not.toContain(badge.emoji)
    expect(timezoneCopy()['zh-CN']!.title).not.toContain(badge.emoji)
  })

  it('正文与去重键不变：徽记只加在标题开头，正文一个字没动', () => {
    const entry = readyCopy({ ...moment, lede: '今日要点。' })['zh-CN']!
    expect(entry.body).toContain('今日要点。')
    expect(entry.body).not.toContain(badge.emoji)
  })
})

describe('日报这一侧不许自己写一份徽记', () => {
  it('源码里没有 emoji 与干支的字面量（值只能来自那张表）', () => {
    const source = readFileSync(join(__dirname, 'dailyBriefingNoticeSentences.ts'), 'utf8')
    expect(source).not.toContain(badge.emoji)
    expect(source).not.toContain(badge.zodiac['zh-CN'])
    // 也不许把英文动物名写死（英文只动物名，但同样来自表）。
    expect(source).not.toContain(`'${badge.zodiac['en-US']}'`)
  })
})

describe('手动「发布频道」的 caption 也要有徽记标题行（用户 2026-12-04）', () => {
  // 构造器只吃「导读文本 + 语言」两个输入：两条发送路径（自动那条的图、手动这条）用的是同一份入参形状。
  const documentWith = (lede: string) => ({ lede })

  it('中文：徽记标题行在最前，空行之后才是导读', () => {
    const caption = briefingPushCaption(documentWith('今日要点：ETF 继续流出。'), 'zh-CN')
    expect(caption).toBe(`${briefingBadgeTitleLine('zh-CN')}\n\n今日要点：ETF 继续流出。`)
    expect(caption.startsWith(`${badge.emoji} ${badge.zodiac['zh-CN']}`)).toBe(true)
  })

  it('英文：只写动物名，不带干支', () => {
    const caption = briefingPushCaption(documentWith('ETF flows stay negative.'), 'en-US')
    expect(caption.startsWith(`${badge.emoji} ${badge.zodiac['en-US']} `)).toBe(true)
    expect(caption).not.toMatch(/Hai|Zhu/i)
  })

  it('导读为空时只留标题行（不留一个空段）', () => {
    expect(briefingPushCaption(documentWith('   '), 'zh-CN')).toBe(briefingBadgeTitleLine('zh-CN'))
  })
})

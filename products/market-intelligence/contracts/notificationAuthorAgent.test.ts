import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { agentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'

/** 角色表的 `zodiacKey` → 署名 agentId；找不到返回 undefined，不硬映射。 */
const notificationAuthorOf = (zodiacKey: string): string | undefined =>
  agentRoles.find(role => role.zodiacKey === zodiacKey)?.agentId

/**
 * 推送署谁的名字（2026-12-10）：三个旧智能体 `daily-brief-editor` / `news-sentiment-analyst` /
 * `macro-event-analyst` 已按用户要求退役、不再注册，所以**任何**推送的 `sourceAgentId` 或历史会话
 * 归位的 `agentId` 都不许再指它们——指着一个不存在的角色，读者在手机上回复会被交给没人接的身份。
 *
 * 这里是「署名」的判据，不涉及推送文案与触发条件。
 */
const RETIRED = ['daily-brief-editor', 'news-sentiment-analyst', 'macro-event-analyst'] as const

const sourceRoot = join(process.cwd(), 'products/market-intelligence')
const walk = (dir: string): string[] => readdirSync(dir).flatMap(entry => {
  const full = join(dir, entry)
  if (statSync(full).isDirectory()) return walk(full)
  return full.endsWith('.ts') && !full.includes('.test.') ? [full] : []
})

describe('推送署名只用已注册的生肖角色', () => {
  it('三条推送各自的作者都能解析到角色表里的 agentId', () => {
    // 新闻线：契约里那份单源（`NEWS_SENTIMENT_NOTIFICATION_AGENT_ID`）当前就是申猴。
    expect(agentRoles.some(role => role.agentId === 'zodiac-monkey' && role.zodiacKey === 'news-sentiment')).toBe(true)
    // 简报与宏观发布：走 `notificationAuthorOf` 的唯一来源，键是角色表的 `zodiacKey`（camelCase）。
    expect(notificationAuthorOf('dailyBriefing')).toBe('zodiac-rabbit')
    expect(notificationAuthorOf('macro-calendar')).toBe('zodiac-dragon')
  })

  it('键写错就解析不到：写 `daily-briefing` 会让署名静默消失', () => {
    // 角色表的 `zodiacKey` 是 `dailyBriefing`（camelCase）。写成 kebab 形式的键不会报错，
    // 只会让 `sourceAgentId` 缺席——读者那条推送从此没有作者，而代码看起来「正常」。
    expect(notificationAuthorOf('daily-briefing')).toBeUndefined()
    expect(notificationAuthorOf('')).toBeUndefined()
  })

  it('生产代码里不许再把退役智能体id写进署名或会话归位', () => {
    const offenders = walk(sourceRoot)
      .filter(file => !file.endsWith(basename('productAgents.ts')) && !file.endsWith(basename('notificationAuthorAgent.ts')))
      .flatMap(file => {
        const text = readFileSync(file, 'utf8')
        return RETIRED
          .filter(id => new RegExp(`(?:sourceAgentId|agentId)\\s*:\\s*['"\`]${id}['"\`]`, 'u').test(text))
          .map(id => `${basename(file)}: ${id}`)
      })
    expect(offenders).toEqual([])
  })
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 日历取证员技能（用户 2026-12-10 定：取证改成一次一条、零上下文的一次性任务）。
 *
 * C3b-2（架构师 §11.2.4）：产品 manifest 不再登记独立的 `calendar-evidence-scout` agent——
 * 实际在用的是 `event-watch/skills/calendar-evidence-scout` 技能与 `ox-division-fetcher`（铁角）角色。
 * 技能注册与产品 agent 清单由产品 `eventWatchPackageManifest.test.ts` / `zodiacAgents.test.ts` 管；
 * 这里守住技能正文的结构化输出契约与禁令。
 */
const SKILL = readFileSync(join(import.meta.dirname, 'calendar-evidence-scout', 'SKILL.md'), 'utf8')

describe('日历取证员技能', () => {
  it('defines the structured output contract in its skill, with the same prohibitions', () => {
    for (const marker of ['不带历史', '不猜', '不写库']) {
      expect(SKILL, `skill 文本缺「${marker}」`).toContain(marker)
    }
    // 结构化结果的闭集：查到了 / 页面没有 / 没有官方页 / 没有手段，四态拆开。
    for (const state of ['"state": "found"', '"state": "not-found"', '"state": "no-public-page"', '"state": "no-means"']) {
      expect(SKILL).toContain(state)
    }
    // 它是取证，不是解读：不许把发布解读那份的骨架拿进来。
    expect(SKILL).not.toContain('ox-macro-event-analysis')
  })
})

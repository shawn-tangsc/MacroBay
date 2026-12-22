import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 发版作业要在**真产出的包里**点名断言新资源真的在（0.5.2 前，技能与头像刚搬过位置）。
 *
 * 只靠 `electron-builder.yml` 的静态守卫不够：`extraResources` 配对了，electron-builder
 * 仍可能因为过滤器/改名把目录漏掉（0.5.0 的 ds-bot 就是配对了却少了 node_modules）。
 * 所以每个打包作业（macOS arm64 / macOS x64 / Windows）在打包后都要断言：
 *   - 平台技能根 `skills/platform`
 *   - 跨能力共享技能根 `skills/shared`
 *   - 每个带 skills/ 的能力包 `skills/capabilities/<id>`
 *   - 通用层头像 `assets/avatars`
 */

const REPO = process.cwd()
const RELEASE = readFileSync(join(REPO, '.github/workflows/release.yml'), 'utf8')
const JOBS = ['macos', 'macos-x64', 'windows']

/** 一个 job 的正文：从 `  <name>:` 到下一个 job 之前。 */
function jobBlock(name) {
  const starts = [...RELEASE.matchAll(/^ {2}([a-z0-9-]+):\s*$/gmu)].map((match) => ({
    name: match[1],
    index: match.index ?? 0
  }))
  const position = starts.findIndex((entry) => entry.name === name)
  if (position < 0) throw new Error(`release.yml 里没有 job ${name}`)
  const from = starts[position].index
  const to = position + 1 < starts.length ? starts[position + 1].index : RELEASE.length
  return RELEASE.slice(from, to)
}

describe('发版作业断言包内的技能与头像', () => {
  for (const job of JOBS) {
    it(`${job}: 打包后断言 skills/platform、skills/shared、skills/capabilities/*、assets/avatars 都在`, () => {
      const block = jobBlock(job)
      expect(block, `${job} 没有包内技能/头像断言步骤`).toContain('Assert the packaged app carries skills and avatars')
      expect(block, `${job} 没有断言平台技能根`).toContain('skills/platform/find-skills/SKILL.md')
      expect(block, `${job} 没有断言共享技能根`).toContain('skills/shared/capability-map/SKILL.md')
      expect(block, `${job} 没有断言通用层头像`).toContain('assets/avatars/chief-avatar.jpg')
      expect(block, `${job} 没有逐能力包断言 skills/capabilities/<id>`).toContain('skills/capabilities/')
    })
  }
})

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { weMediaDeputyRoles, weMediaLeadRole } from './roles'

const here = dirname(fileURLToPath(import.meta.url))
const packageRoot = resolve(here, '..')

function sourceFiles(dir: string): string[] {
  const files: string[] = []
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'generated') continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) files.push(...sourceFiles(path))
    else if (/\.(ts|tsx|mts)$/u.test(name) && !/\.test\./u.test(name)) files.push(path)
  }
  return files
}

const RETIRED_SKILL_IDS = [
  'publish-angle-skill-v1',
  'publish-write-skill-v1',
  'publish-review-skill-v1',
  'publish-playbook-skill-v1',
  'publish-material-skill-v1',
  'publish-deep-review-skill-v1'
] as const

describe('巳蛇候选初读技能与工具提示', () => {
  it('weMediaLeadRole 挂上 publish-candidate-gate 技能，并提示初读与挑选工具；小弟不挂', () => {
    expect(weMediaLeadRole.skillIds).toContain('publish-candidate-gate-skill-v1')
    expect(weMediaLeadRole.tools).toEqual(expect.arrayContaining([
      'read_post_candidate', 'decide_post_candidate', 'get_post_candidate',
      'list_post_candidate_context'
    ]))
    expect(weMediaLeadRole.tools).not.toContain('list_post_candidates')
    expect(weMediaLeadRole.tools).not.toContain('pick_post_candidates')
    for (const deputy of weMediaDeputyRoles) {
      expect(deputy.skillIds).not.toContain('publish-candidate-gate-skill-v1')
      expect(deputy.tools).not.toContain('read_post_candidate')
      expect(deputy.tools).not.toContain('list_post_candidate_context')
    }
  })

  it('旧 8 棒专用技能已退役：所有角色不再挂载，源码不再出现旧路径', () => {
    for (const role of [weMediaLeadRole, ...weMediaDeputyRoles]) {
      for (const retired of RETIRED_SKILL_IDS) {
        expect(role.skillIds, `${role.agentId} 仍挂 ${retired}`).not.toContain(retired)
      }
    }
    const roles = readFileSync(resolve(here, './roles.ts'), 'utf8')
    for (const retired of RETIRED_SKILL_IDS) expect(roles).not.toContain(retired)
    const personaGenerator = readFileSync(resolve(here, '../../shared-contracts/zodiacPresetPersona.ts'), 'utf8')
    for (const oldPath of ['publish-angle', 'publish-write', 'publish-review', 'publish-playbook', 'PUBLICATION_WRITING']) {
      expect(personaGenerator, oldPath).not.toContain(oldPath)
    }
  })

  it('仍在用的技能目录存在：publish-candidate-gate、plain-speech、three-step 三棒规则', () => {
    expect(existsSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'))).toBe(true)
    expect(existsSync(resolve(here, '../../shared-skills/plain-speech/SKILL.md'))).toBe(true)
    for (const file of ['0-initial.md', '1-body.md', '2-final.md']) {
      expect(existsSync(resolve(here, '../skills/three-step', file)), file).toBe(true)
    }
  })
})

describe('博主帖只读观点/争议素材（E4，2026-12-24）', () => {
  it('巳蛇与苍鳞的工具表都含 get_blogger_posts', () => {
    expect(weMediaLeadRole.tools).toContain('get_blogger_posts')
    const canglin = weMediaDeputyRoles.find((role) => role.zodiacKey === 'material-canglin')
    expect(canglin?.tools).toContain('get_blogger_posts')
  })
})

describe('E5 不混入边界（2026-12-24）', () => {
  it('we-media 源码不 import event-trade，也不含申猴交接/读者推送读口', () => {
    const forbidden = [
      /@capabilities\/event-trade/u,
      /eventTradeReadPorts/u,
      /queryMonkeyHandoffs/u,
      /queryMonkeyHandoff(?:Events|Leads)/u,
      /querySuddenEventHandoffs/u,
      /monkeyHandoff/u,
      /intelligence\.monkey\.handoff/u,
      /readerPush/u,
      /reader-push/u
    ]
    const hits: string[] = []
    for (const file of sourceFiles(packageRoot)) {
      const source = readFileSync(file, 'utf8')
      for (const pattern of forbidden) {
        if (pattern.test(source)) hits.push(`${file} :: ${pattern}`)
      }
    }
    expect(hits).toEqual([])
  })

  it('角色工具表不含交接单、线索决定或读者推送稿工具', () => {
    const forbidden = /handoff|monkey|eventTrade|event_trade|readerPush|reader_push|leadDecision/iu
    for (const role of [weMediaLeadRole, ...weMediaDeputyRoles]) {
      for (const tool of role.tools) {
        expect(tool, `${role.zodiacKey} 的工具表混入了 ${tool}`).not.toMatch(forbidden)
      }
    }
  })

  it('we-media 只从 intelligence 取新闻/候选来源读口，并从 event-watch 取 §9.45 公开证据读口', () => {
    const runtime = readFileSync(resolve(here, '../entry/configureWeMediaRuntime.ts'), 'utf8')
    const keys = [...runtime.matchAll(/readPorts\.get(?:<[^>]*>)?\(\s*'([^']+)'\s*\)/gu)].map((match) => match[1])
    expect([...new Set(keys)].sort()).toEqual(['event-watch', 'intelligence'])
    expect(runtime).toContain('postCandidateSourceReadPort')
    expect(runtime).toContain('eventWatchEvidencePort')
    expect(runtime).not.toMatch(/queryMonkeyHandoff|handoffReadPort|leadReadPort|readerPush/iu)
    const contract = readFileSync(resolve(here, '../contracts/candidateSourcePort.ts'), 'utf8')
    expect(contract).toContain('readWorthyTopics')
    expect(contract).toContain('readBloggerPosts')
    expect(contract).toContain('readNewsMaterials')
    expect(contract).not.toMatch(/@capabilities\/intelligence|@capabilities\/event-trade|node:sqlite/u)
  })
})

describe('三个单人 wake 入口（fresh-part 收口归平台）', () => {
  it('只经平台 wakeDshBotByName，不自己造 send/new-part', () => {
    for (const path of [
      '../candidates/candidateGateJob.ts',
      '../workflow/postGenerationRevisionWake.ts'
    ]) {
      const source = readFileSync(resolve(here, path), 'utf8')
      expect(source).toContain("from '@platform/ai/agent/capabilities/askBot'")
      expect(source).toContain('wakeDshBotByName')
      expect(source).not.toContain('startFreshPart')
      expect(source).not.toContain('new-part')
    }
  })
})

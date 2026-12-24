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

describe('巳蛇候选初读技能与工具提示', () => {
  it('weMediaLeadRole 挂上 publish-candidate-gate 技能，并提示初读与挑选工具；小弟不挂', () => {
    expect(weMediaLeadRole.skillIds).toContain('publish-candidate-gate-skill-v1')
    expect(weMediaLeadRole.tools).toEqual(expect.arrayContaining([
      'read_post_candidate', 'decide_post_candidate', 'get_post_candidate',
      'list_post_candidate_context', 'list_post_candidates', 'pick_post_candidates'
    ]))
    for (const deputy of weMediaDeputyRoles) {
      expect(deputy.skillIds).not.toContain('publish-candidate-gate-skill-v1')
      expect(deputy.tools).not.toContain('read_post_candidate')
      expect(deputy.tools).not.toContain('list_post_candidates')
      expect(deputy.tools).not.toContain('pick_post_candidates')
    }
  })

  it('技能目录 publish-candidate-gate/SKILL.md 存在', () => {
    expect(existsSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'))).toBe(true)
  })
})

describe('博主帖只读观点/争议素材（E4，2026-12-24）', () => {
  it('巳蛇与苍鳞的工具表都含 get_blogger_posts', () => {
    expect(weMediaLeadRole.tools).toContain('get_blogger_posts')
    const canglin = weMediaDeputyRoles.find((role) => role.zodiacKey === 'material-canglin')
    expect(canglin?.tools).toContain('get_blogger_posts')
  })

  it('三本技能都写明博主帖只作观点/争议素材与引用要求，素材单带确认状态', () => {
    const material = readFileSync(resolve(here, '../skills/publish-material/SKILL.md'), 'utf8')
    expect(material).toContain('get_blogger_posts')
    expect(material).toContain('观点／争议素材')
    expect(material).toContain('@handle')
    expect(material).toContain('发布时间')
    expect(material).toContain("textState='unreadable'")
    expect(material).toContain('不进 `news_material`、不评新闻分')
    expect(material).toContain('确认状态')
    expect(material).toContain('未记录')
    const write = readFileSync(resolve(here, '../skills/publish-write/SKILL.md'), 'utf8')
    expect(write).toContain('确认状态按素材单／申猴判读的「确认状态」写')
    expect(write).toContain('博主帖只能当观点／争议素材')
    expect(write).toContain('@handle 与原帖链接')
    const review = readFileSync(resolve(here, '../skills/publish-review/SKILL.md'), 'utf8')
    expect(review).toContain('确认状态核对')
    expect(review).toContain('博主帖引用核对')
    expect(review).toContain('argument-unsound')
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

  it('we-media 只从 intelligence 的 readPorts 取 postNewsReadPort 与 postCandidateSourceReadPort', () => {
    const runtime = readFileSync(resolve(here, '../entry/configureWeMediaRuntime.ts'), 'utf8')
    const keys = [...runtime.matchAll(/readPorts\.get(?:<[^>]*>)?\(\s*'([^']+)'\s*\)/gu)].map((match) => match[1])
    expect([...new Set(keys)]).toEqual(['intelligence'])
    expect(runtime).toContain('postCandidateSourceReadPort')
    expect(runtime).not.toMatch(/queryMonkeyHandoff|handoffReadPort|leadReadPort|readerPush/iu)
    const contract = readFileSync(resolve(here, '../contracts/candidateSourcePort.ts'), 'utf8')
    expect(contract).toContain('readWorthyTopics')
    expect(contract).toContain('readBloggerPosts')
    expect(contract).toContain('readNewsMaterials')
    expect(contract).not.toMatch(/@capabilities\/intelligence|@capabilities\/event-trade|node:sqlite/u)
  })
})

describe('观点主内容起单技能口径（§9.9，2026-12-24）', () => {
  it('素材／写稿／审稿三本都写明观点主内容只当观点不当事实读数', () => {
    const material = readFileSync(resolve(here, '../skills/publish-material/SKILL.md'), 'utf8')
    expect(material).toContain('主内容是观点／争议素材')
    expect(material).toContain('不把 `get_news_material` 当本单新闻判读')
    expect(material).toContain('`confirmation` 不适用于观点素材')
    const write = readFileSync(resolve(here, '../skills/publish-write/SKILL.md'), 'utf8')
    expect(write).toContain('观点主内容按观点／争议流量稿写')
    expect(write).toContain('不编申猴判读／读数')
    const review = readFileSync(resolve(here, '../skills/publish-review/SKILL.md'), 'utf8')
    expect(review).toContain('观点主内容核对')
    expect(review).toContain('不得以「无申猴判读」判不过')
  })

  it('publish-candidate-gate 抽调说明按方案②：primaryMaterialId?/primaryViewId? 至少一个，观点可作主内容', () => {
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    expect(gate).toContain('pick_post_candidates({ pickPass, primaryMaterialId?, primaryViewId?, supplementaryMaterialIds?, readerMessage? })')
    expect(gate).toContain('两个 primary 至少给一个')
    expect(gate).toContain('只给 primaryViewId')
    expect(gate).toContain('只当观点或争议素材')
    expect(gate).toContain('@handle')
    expect(gate).not.toContain('至少 1 条主素材')
  })

  it('§9.10 提示词：评分表/最合适/同题三层与 context 提示在技能/唤醒里，代码不做分数或语义去重', () => {
    const gate = readFileSync(resolve(here, '../skills/publish-candidate-gate/SKILL.md'), 'utf8')
    for (const phrase of [
      '评分表', '受众面 25', '爆点强度 25', '钱包相关 20', '时效与势能 15', '来源硬度 10', '可写度 5',
      '≥85 首选', '70–84 能写', '55–69 备选', '<55 不建议', '最合适', 'list_post_candidate_context',
      'duplicateOf', 'supersedesId', '已发或在编同题不再写', 'hotTopics', '现场复核', '不可核',
      '结构化指针只能同池', 'nextCursor', '翻页', '浏览量跃升'
    ]) expect(gate).toContain(phrase)
    expect(gate).not.toContain('讨论量')
    expect(gate).not.toContain('虚线卡留在池里')
    const gateWake = readFileSync(resolve(here, '../candidates/candidateGateJob.ts'), 'utf8')
    expect(gateWake).toContain('list_post_candidate_context({ gateSessionId, candidateId })')
    expect(gateWake).toContain('hotTopics')
    const pickWake = readFileSync(resolve(here, '../candidates/candidatePickJob.ts'), 'utf8')
    expect(pickWake).toContain('list_post_candidate_context({ pickPass })')
    expect(pickWake).toContain('最合适')
    expect(pickWake).toContain('hotTopics')
    const write = readFileSync(resolve(here, '../store/candidateWrite.ts'), 'utf8')
    expect(write).toContain('normalizeCandidateUrl')
    expect(write).toContain('normalizeCandidateTitle')
    expect(write).not.toMatch(/levenshtein|similarity|cosine|embedding/u)
  })

  it('三个单人 wake 入口只经平台 wakeDshBotByName，不自己造 send/new-part（fresh-part 收口归平台）', () => {
    for (const path of [
      '../candidates/candidateGateJob.ts',
      '../candidates/candidatePickJob.ts',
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

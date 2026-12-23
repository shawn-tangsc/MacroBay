import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { retrospectCapabilityManifest } from './capability.manifest'
import { RETROSPECT_HORSE_AGENT_ID, retrospectAgentDeclarations, retrospectAgentRoles } from './agents/roles'
import { RETROSPECT_B1_METHODS, RETROSPECT_READ_METHODS } from './contracts/methods'
import { retrospectActorDeclaration } from './contracts/workLogActorDeclaration'

/**
 * 午马 v2（持仓 + 复盘）身份与旧定位剥离守卫（R52 B0 / N31 / P1 / P13）。
 *
 * 判据：
 * 1. manifest v2：名称「持仓复盘台 / Position review desk」、summary 两语重写，旧定位词 0 残留；
 * 2. 角色行 `zodiac-horse`：岗位「持仓复盘 / Position review」、skills 为 holdings-review + plain-speech、
 *    B0 不声明任何读口工具（声明不跑在实现前面），仍未启用；
 * 3. 新技能 `skills/holdings-review/SKILL.md` 在、旧 `skills/daily-review` 不在；
 * 4. 本包生产文件与 README 不出现旧定位词、旧技能名与旧情报读口。
 */
const PACKAGE_ROOT = import.meta.dirname
const OLD_POSITIONING = [
  '同一场发布的第二次运行',
  'second run over the same release',
  '跟首份比',
  'daily-review',
  'dailyReview',
  'get_latest_conclusion',
  'get_intelligence_timeline',
  'query_impact_timeline',
  'query_related_events',
  'get_cross_asset_snapshot',
  'get_macro_market_snapshot',
  'get_macro_rates_snapshot',
  'query_macro_calendar',
  'get_daily_pulse',
  'get_evidence_excerpt',
  'get_source_health'
] as const

const DECLARATION_FIELDS_NOT_IN_B2_C = [
  'cards', 'entrypoints', 'internalTools', 'sources'
] as const

function productionSourceFiles(dir: string, out: string[] = []): readonly string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) { productionSourceFiles(full, out); continue }
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue
    if (full === join(PACKAGE_ROOT, 'capability.manifest.test.ts')) continue
    out.push(full)
  }
  return out
}

describe('午马 v2 身份与声明（B0）', () => {
  it('manifest 升到 v8（B2-A surfaces + B2-B 读口 + B2-C/B3-3a 任务），名称/summary 按新定位重写，旧定位 0 残留', () => {
    const manifest = retrospectCapabilityManifest
    expect(manifest.id).toBe('retrospect')
    expect(manifest.version).toBe(8)
    expect(manifest.name).toEqual({ 'zh-CN': '持仓复盘台', 'en-US': 'Position review desk' })
    const summary = JSON.stringify(manifest.summary)
    expect(summary).toContain('币安')
    expect(summary).toContain('OKX')
    expect(summary).toContain('不交易')
    for (const phrase of OLD_POSITIONING) {
      expect(summary, `summary 仍有旧词 ${phrase}`).not.toContain(phrase)
    }
    expect(manifest.summary['zh-CN']).not.toContain('复盘台')
  })

  it('角色行：岗位「持仓复盘 / Position review」，技能 holdings-review + plain-speech，B2 启用且无工具声明', () => {
    expect(RETROSPECT_HORSE_AGENT_ID).toBe('zodiac-horse')
    const roles = retrospectAgentRoles.filter((row) => row.agentId === 'zodiac-horse')
    expect(roles).toHaveLength(1)
    const role = roles[0]!
    expect(role.enabled).toBe(true)
    expect(role.title).toBe('午马 · 持仓复盘台')
    expect(role.moduleName).toBe('持仓复盘')
    expect(role.moduleNameEn).toBe('Position review')
    expect(role.skillIds).toEqual(['holdings-review-skill-v1', 'plain-speech-skill-v1'])
    expect(role.tools).toEqual([])
    for (const phrase of OLD_POSITIONING) {
      expect(role.description, `角色描述仍有旧词 ${phrase}`).not.toContain(phrase)
    }
    expect(role.description).toContain('只读')
    expect(role.description).toContain('不交易')
  })

  it('manifest 声明的 agent 投影与角色行一致：skills 两条、tools 为空', () => {
    expect(retrospectAgentDeclarations).toHaveLength(1)
    const agent = retrospectAgentDeclarations[0]!
    expect(agent.id).toBe('zodiac-horse')
    expect(agent.role).toBe('lead')
    expect(agent.skills).toEqual(['holdings-review', 'plain-speech'])
    expect(agent.tools).toEqual([])
    expect(agent.roleTitle).toEqual({ 'zh-CN': '持仓复盘', 'en-US': 'Position review' })
  })

  it('工作记录声明随 B2 启用（首页不再 offline），快照同步写点与标题键已落', () => {
    expect(retrospectActorDeclaration.enabled).toBe(true)
    expect(retrospectActorDeclaration.writePoints).toEqual(['W1'])
    expect(retrospectActorDeclaration.eventKinds).toEqual(['work'])
    expect(retrospectActorDeclaration.titleKeys).toEqual([
      'pages.intelligence.portal.dashboard.workLog.title.horse.snapshot',
      'pages.intelligence.portal.dashboard.workLog.title.horse.ledger'
    ])
    expect(retrospectActorDeclaration.detailRef).toEqual(['snapshot', 'run'])
    expect(retrospectActorDeclaration.explicitlyExcluded).toContain('B2')
  })

  it('B2-C 声明 surfaces.portfolio-cockpit + jobs；仍不提前声明 cards/entrypoints/internalTools/sources', () => {
    const declared = new Set(Object.keys(retrospectCapabilityManifest))
    for (const field of DECLARATION_FIELDS_NOT_IN_B2_C) {
      expect(declared.has(field), `B2-C 不该声明 ${field}`).toBe(false)
    }
    expect(retrospectCapabilityManifest.settings).toEqual([{
      id: 'exchange-connections',
      title: { 'zh-CN': '交易所账户与同步', 'en-US': 'Exchange accounts and sync' },
      component: './settings/ExchangeConnectionPanel.tsx'
    }])
    expect(retrospectCapabilityManifest.ipc.length).toBeGreaterThan(0)
    expect(retrospectCapabilityManifest.ipc.map((item) => item.channel)).toContain('retrospect.getEgressIp')
    expect(retrospectCapabilityManifest.surfaces).toEqual([{
      id: 'portfolio-cockpit',
      kind: 'drawer',
      title: { 'zh-CN': '午马 · 持仓复盘', 'en-US': 'Horse · Position review' },
      component: './ui/portfolio/PortfolioDrawer',
      primary: true,
      data: { entrypoints: ['get_portfolio_snapshot'] }
    }])
    expect(retrospectCapabilityManifest.jobs).toEqual([
      { id: 'retrospect.snapshot-refresh' },
      { id: 'retrospect.trade-sync' },
      { id: 'retrospect.trade-reconcile' },
      { id: 'retrospect.retention-prune' }
    ])
  })

  it('B3-3a 方法 16 条：出口 IP、持仓快照与交易列表/详情读进入读方法常量与 manifest ipc', () => {
    expect(RETROSPECT_READ_METHODS.getEgressIp).toBe('retrospect.getEgressIp')
    expect(RETROSPECT_READ_METHODS.getPortfolioSnapshot).toBe('retrospect.getPortfolioSnapshot')
    expect(RETROSPECT_READ_METHODS.listTrades).toBe('retrospect.listTrades')
    expect(RETROSPECT_READ_METHODS.getTradeDetail).toBe('retrospect.getTradeDetail')
    expect(RETROSPECT_B1_METHODS).toHaveLength(16)
    expect([...RETROSPECT_B1_METHODS].sort()).toEqual([...retrospectCapabilityManifest.ipc.map((item) => item.channel)].sort())
  })
})

describe('午马新技能与旧技能剥离（N31 / P1）', () => {
  const skillPath = join(PACKAGE_ROOT, 'skills/holdings-review/SKILL.md')

  it('新技能 holdings-review 在且有五段复盘与只读/不预测约束', () => {
    expect(existsSync(skillPath)).toBe(true)
    const skill = readFileSync(skillPath, 'utf8')
    expect(skill.trim().length).toBeGreaterThan(200)
    for (const section of ['总述', '过程', '结果构成', '我看到的', '缺口与不确定性']) {
      expect(skill, `skill 缺五段之一：${section}`).toContain(section)
    }
    expect(skill).toContain('只读')
    expect(skill).toContain('不预测')
    expect(skill).toContain('不能写')
    for (const phrase of OLD_POSITIONING) {
      expect(skill, `skill 仍有旧词 ${phrase}`).not.toContain(phrase)
    }
  })

  it('旧技能 daily-review 已从本包剥离', () => {
    expect(existsSync(join(PACKAGE_ROOT, 'skills/daily-review'))).toBe(false)
  })
})

describe('本包旧定位 0 残留（N31）', () => {
  it('生产源文件与 README 不含旧定位、旧技能名、旧情报读口', () => {
    const files = [...productionSourceFiles(PACKAGE_ROOT), join(PACKAGE_ROOT, 'README.md')]
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      for (const phrase of OLD_POSITIONING) {
        expect(source.includes(phrase), `${file} 仍有旧词「${phrase}」`).toBe(false)
      }
    }
  })
})

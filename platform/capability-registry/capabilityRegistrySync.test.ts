import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  buildCapabilityRegistry, CAPABILITY_REGISTRY_PATH, CAPABILITY_SETTINGS_LOADERS_PATH,
  CAPABILITY_ANALYSIS_HOOKS_SWITCHES_PATH,
  CAPABILITY_SURFACE_LOADERS_PATH, CAPABILITY_WORK_LOG_ACTORS_PATH, CAPABILITY_SOURCE_REGISTRY_PATH,
  CAPABILITY_WINDOW_LOADERS_PATH,
  CAPABILITY_TOOLS_PATH, auditCapabilitySources, discoverCapabilityManifests, generateCapabilityRegistry, renderCapabilityRegistryFile,
  renderCapabilitySettingsLoadersFile, renderCapabilitySurfaceLoadersFile,
  renderCapabilityWindowLoadersFile,
  renderCapabilityToolsFile, renderCapabilityWorkLogActorsFile, renderSourceRegistryFile
} from '@platform/capability-registry'

/**
 * G8：注册表一致——`capabilities/generated/capabilityRegistry.ts` 必须与「扫 manifest 得到的
 * 声明」一致；生成器幂等（重跑不变）；扫描只认 manifest，排除目录不报错。
 */
describe('G8 capability registry consistency guard', () => {
  it('discovers every capability directory that ships a manifest; manifest-less/excluded dirs are skipped', async () => {
    const capabilitiesRoot = join(process.cwd(), 'capabilities')
    const expected = readdirSync(capabilitiesRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      // 发现规则显式排除的底座目录（data-sources / settings-hub / shared-skills / _template）：
      // data-sources 的 common manifest 走 `discoverCommonCapabilityManifests`，不进能力注册表。
      .filter((name) => !['data-sources', 'settings-hub', 'shared-skills', 'generated', '_template'].includes(name))
      .filter((name) => existsSync(join(capabilitiesRoot, name, 'capability.manifest.ts')))
      .sort((left, right) => left.localeCompare(right))
    const discovered = await discoverCapabilityManifests(process.cwd())
    const ids = discovered.map((entry) => entry.capabilityId)
    expect(expected.length).toBeGreaterThanOrEqual(2)
    expect(ids).toEqual(expected)
    expect(ids).toEqual(expect.arrayContaining(['event-watch', 'we-media']))
    expect(ids).not.toContain('data-sources')
    expect(ids).not.toContain('settings-hub')
    expect(ids).not.toContain('shared-skills')
  })

  it('generated capabilityRegistry.ts matches the declarations read from manifests', async () => {
    const { capabilities, content, settingsLoadersContent, surfaceLoadersContent, workLogActorsContent, analysisHooksSwitchesContent, sourceRegistryContent, capabilityToolsContent, windowLoadersContent } = await buildCapabilityRegistry(process.cwd())
    const actual = readFileSync(join(process.cwd(), CAPABILITY_REGISTRY_PATH), 'utf8')
    expect(
      actual,
      '生成物与当前能力包 manifest 不一致，请运行 pnpm generate:capabilities'
    ).toBe(content)
    expect(content).toContain('export const capabilityRegistry = [')
    expect(content).toContain('declaration: {')
    expect(content).not.toContain('() => import(')
    expect(content).not.toMatch(/\bload(?:AgentPersonas|EntrypointHandlers|CardComponents|CardDetails|SurfaceComponents|JobHandlers|SourceParsers)?:/u)
    for (const entry of capabilities) {
      expect(content).toContain(JSON.stringify(entry.capabilityId))
    }
    const loadersPath = join(process.cwd(), CAPABILITY_SETTINGS_LOADERS_PATH)
    expect(existsSync(loadersPath), '缺少生成的 capabilitySettingsLoaders.ts').toBe(true)
    const actualLoaders = readFileSync(loadersPath, 'utf8')
    expect(
      actualLoaders,
      '设置装载表与当前能力包 manifest 不一致，请运行 pnpm generate:capabilities'
    ).toBe(settingsLoadersContent)
    expect(actualLoaders).toContain('export const capabilitySettingsLoaders =')
    const surfaceLoadersPath = join(process.cwd(), CAPABILITY_SURFACE_LOADERS_PATH)
    expect(existsSync(surfaceLoadersPath), '缺少生成的 capabilitySurfaceLoaders.ts').toBe(true)
    const actualSurfaceLoaders = readFileSync(surfaceLoadersPath, 'utf8')
    expect(
      actualSurfaceLoaders,
      '能力入口装载表与当前能力包 manifest 不一致，请运行 pnpm generate:capabilities'
    ).toBe(surfaceLoadersContent)
    expect(actualSurfaceLoaders).toContain('export const capabilitySurfaceLoaders =')
    const windowLoadersPath = join(process.cwd(), CAPABILITY_WINDOW_LOADERS_PATH)
    expect(existsSync(windowLoadersPath), '缺少生成的 capabilityWindowLoaders.ts').toBe(true)
    const actualWindowLoaders = readFileSync(windowLoadersPath, 'utf8')
    expect(
      actualWindowLoaders,
      '能力窗口入口装载表与当前能力包 manifest 不一致，请运行 pnpm generate:capabilities'
    ).toBe(windowLoadersContent)
    expect(actualWindowLoaders).toContain('export const capabilityWindowLoaders =')
    const workLogActorsPath = join(process.cwd(), CAPABILITY_WORK_LOG_ACTORS_PATH)
    expect(existsSync(workLogActorsPath), '缺少生成的 capabilityWorkLogActors.ts').toBe(true)
    const actualWorkLogActors = readFileSync(workLogActorsPath, 'utf8')
    expect(
      actualWorkLogActors,
      '工作记录 actor 声明汇总与当前能力包 manifest 不一致，请运行 pnpm generate:capabilities'
    ).toBe(workLogActorsContent)
    expect(actualWorkLogActors).toContain('export const capabilityWorkLogActorDeclarations =')
    const analysisHooksSwitchesPath = join(process.cwd(), CAPABILITY_ANALYSIS_HOOKS_SWITCHES_PATH)
    expect(existsSync(analysisHooksSwitchesPath), '缺少生成的 analysisHooksSwitches.ts').toBe(true)
    const actualAnalysisHooksSwitches = readFileSync(analysisHooksSwitchesPath, 'utf8')
    expect(
      actualAnalysisHooksSwitches,
      'hooks 驱动身份开关生成物与当前能力包 manifest 不一致，请运行 pnpm generate:capabilities'
    ).toBe(analysisHooksSwitchesContent)
    expect(actualAnalysisHooksSwitches).toContain('capabilityAnalysisHooksSwitches')
    expect(actualAnalysisHooksSwitches).toContain('derivatives')
    expect(actualAnalysisHooksSwitches).toContain('derivativesAnalysisHooksSwitch')
    const sourceRegistryPath = join(process.cwd(), CAPABILITY_SOURCE_REGISTRY_PATH)
    expect(existsSync(sourceRegistryPath), '缺少生成的 sourceRegistry.ts').toBe(true)
    const actualSourceRegistry = readFileSync(sourceRegistryPath, 'utf8')
    expect(
      actualSourceRegistry,
      '源注册表生成物与当前能力包 manifest 不一致，请运行 pnpm generate:capabilities'
    ).toBe(sourceRegistryContent)
    expect(actualSourceRegistry).toContain('export const sourceCatalogEntries')
    expect(actualSourceRegistry).toContain('export const providerSourceItems')
    const capabilityToolsPath = join(process.cwd(), CAPABILITY_TOOLS_PATH)
    expect(existsSync(capabilityToolsPath), '缺少生成的 capabilityTools.ts').toBe(true)
    const actualCapabilityTools = readFileSync(capabilityToolsPath, 'utf8')
    expect(
      actualCapabilityTools,
      '能力工具生成物与当前能力包 manifest 不一致，请运行 pnpm generate:capabilities'
    ).toBe(capabilityToolsContent)
    expect(actualCapabilityTools).toContain('export const capabilityTools')
  })

  it('generator is idempotent: second run writes nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'capability-registry-test-'))
    try {
      const first = await generateCapabilityRegistry({ workspaceRoot: process.cwd(), outputDir: dir })
      expect(first.changed).toBe(true)
      const afterFirst = readFileSync(first.filePath, 'utf8')
      const loadersAfterFirst = readFileSync(join(dir, 'capabilitySettingsLoaders.ts'), 'utf8')
      const surfaceLoadersAfterFirst = readFileSync(join(dir, 'capabilitySurfaceLoaders.ts'), 'utf8')
      const windowLoadersAfterFirst = readFileSync(join(dir, 'capabilityWindowLoaders.ts'), 'utf8')
      const workLogActorsAfterFirst = readFileSync(join(dir, 'capabilityWorkLogActors.ts'), 'utf8')
      const analysisHooksSwitchesAfterFirst = readFileSync(join(dir, 'analysisHooksSwitches.ts'), 'utf8')
      const sourceRegistryAfterFirst = readFileSync(join(dir, 'sourceRegistry.ts'), 'utf8')
      const capabilityToolsAfterFirst = readFileSync(join(dir, 'capabilityTools.ts'), 'utf8')
      const second = await generateCapabilityRegistry({ workspaceRoot: process.cwd(), outputDir: dir })
      expect(second.changed).toBe(false)
      expect(readFileSync(first.filePath, 'utf8')).toBe(afterFirst)
      expect(readFileSync(join(dir, 'capabilitySettingsLoaders.ts'), 'utf8')).toBe(loadersAfterFirst)
      expect(readFileSync(join(dir, 'capabilitySurfaceLoaders.ts'), 'utf8')).toBe(surfaceLoadersAfterFirst)
      expect(readFileSync(join(dir, 'capabilityWindowLoaders.ts'), 'utf8')).toBe(windowLoadersAfterFirst)
      expect(readFileSync(join(dir, 'capabilityWorkLogActors.ts'), 'utf8')).toBe(workLogActorsAfterFirst)
      expect(readFileSync(join(dir, 'analysisHooksSwitches.ts'), 'utf8')).toBe(analysisHooksSwitchesAfterFirst)
      expect(readFileSync(join(dir, 'sourceRegistry.ts'), 'utf8')).toBe(sourceRegistryAfterFirst)
      expect(readFileSync(join(dir, 'capabilityTools.ts'), 'utf8')).toBe(capabilityToolsAfterFirst)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('renders settings declarations without generating loaders', () => {
    const content = renderCapabilityRegistryFile([{
      capabilityId: 'demo',
      directory: '/tmp/demo',
      manifestPath: '/tmp/demo/capability.manifest.ts',
      manifest: {
        id: 'demo',
        version: 1,
        name: { 'zh-CN': '示例', 'en-US': 'Demo' },
        agents: [{ id: 'demo-lead', role: 'lead' }],
        sources: [{ sourceId: 's1', providerId: 'site', endpoint: '/x', provider: { sourceId: 's1', providerId: 'site' } }],
        settings: [{
          id: 'cfg-1',
          sources: ['s1'],
          component: './settings/Panel.tsx',
          title: { 'zh-CN': '配置', 'en-US': 'Config' }
        }]
      }
    }])
    expect(content).toContain('"settings": [')
    expect(content).toContain('"./settings/Panel.tsx"')
    expect(content).not.toContain('() => import(')
  })

  it('renders the settings loaders file: lazy-loads via the package ui entry and uses the file name as export', () => {
    const content = renderCapabilitySettingsLoadersFile([{
      capabilityId: 'demo',
      directory: '/tmp/demo',
      manifestPath: '/tmp/demo/capability.manifest.ts',
      manifest: {
        id: 'demo',
        version: 1,
        name: { 'zh-CN': '示例', 'en-US': 'Demo' },
        agents: [{ id: 'demo-lead', role: 'lead' }],
        settings: [
          { id: 'cfg-1', component: './settings/Panel.tsx', title: { 'zh-CN': '配置', 'en-US': 'Config' } },
          { id: 'cfg-2', component: './settings/Other' }
        ]
      }
    }])
    // 用变量拼装动态 import 字面量：G1 平台边界守卫按文本扫 import(...)，测试断言里也不留裸写法。
    const load = 'import('
    expect(content).toContain(
      `  "demo/cfg-1": () => ${load}"@capabilities/demo/ui").then((module) => module.Panel)`
    )
    expect(content).toContain(
      `  "demo/cfg-2": () => ${load}"@capabilities/demo/ui").then((module) => module.Other)`
    )
    expect(content).toContain('as const satisfies Readonly<Record<string, () => Promise<unknown>>>')
  })

  it('renders work log actor declarations in lead order and skips packages without one', () => {
    const content = renderCapabilityWorkLogActorsFile([
      {
        capabilityId: 'late',
        directory: '/tmp/late',
        manifestPath: '/tmp/late/capability.manifest.ts',
        manifest: { id: 'late', version: 1, name: { 'zh-CN': '后', 'en-US': 'Late' }, agents: [{ id: 'late-lead', role: 'lead', order: 20 }] },
        workLogActorExport: 'lateActorDeclaration'
      },
      {
        capabilityId: 'no-actor',
        directory: '/tmp/no-actor',
        manifestPath: '/tmp/no-actor/capability.manifest.ts',
        manifest: { id: 'no-actor', version: 1, name: { 'zh-CN': '无', 'en-US': 'None' }, agents: [{ id: 'none-lead', role: 'lead', order: 5 }] }
      },
      {
        capabilityId: 'early',
        directory: '/tmp/early',
        manifestPath: '/tmp/early/capability.manifest.ts',
        manifest: { id: 'early', version: 1, name: { 'zh-CN': '先', 'en-US': 'Early' }, agents: [{ id: 'early-lead', role: 'lead', order: 10 }] },
        workLogActorExport: 'earlyActorDeclaration'
      }
    ])
    expect(content).toContain('import { earlyActorDeclaration } from "@capabilities/early/capability.manifest"')
    expect(content.indexOf('earlyActorDeclaration }')).toBeLessThan(content.indexOf('lateActorDeclaration }'))
    expect(content).not.toContain('no-actor')
  })

  it('renders an empty settings loaders table when no package declares settings', () => {
    const content = renderCapabilitySettingsLoadersFile([])
    expect(content).toContain(
      'export const capabilitySettingsLoaders = {} as const satisfies Readonly<Record<string, () => Promise<unknown>>>'
    )
  })

  it('renders the surface loaders file and skips surfaces without a component', () => {
    const content = renderCapabilitySurfaceLoadersFile([{
      capabilityId: 'demo',
      directory: '/tmp/demo',
      manifestPath: '/tmp/demo/capability.manifest.ts',
      manifest: {
        id: 'demo',
        version: 1,
        name: { 'zh-CN': '示例', 'en-US': 'Demo' },
        agents: [{ id: 'demo-lead', role: 'lead' }],
        surfaces: [
          { id: 'drawer-one', kind: 'drawer', title: { 'zh-CN': '抽屉', 'en-US': 'Drawer' }, component: './ui/One.tsx' },
          { id: 'detail-only', kind: 'drawer', title: { 'zh-CN': '仅详情', 'en-US': 'Detail only' } },
          { id: 'explicit', kind: 'panel', title: { 'zh-CN': '面板', 'en-US': 'Panel' }, component: { module: './ui/Two', export: 'TwoSurface' } }
        ]
      }
    }])
    const load = 'import('
    expect(content).toContain(
      `  "demo/drawer-one": () => ${load}"@capabilities/demo/ui").then((module) => module.One)`
    )
    expect(content).toContain(
      `  "demo/explicit": () => ${load}"@capabilities/demo/ui").then((module) => module.TwoSurface)`
    )
    expect(content).not.toContain('detail-only')
    expect(renderCapabilitySurfaceLoadersFile([])).toContain('export const capabilitySurfaceLoaders = {}')
  })

  it('renders the window loaders file keyed by capabilityId.entryId via the package ui entry', () => {
    const content = renderCapabilityWindowLoadersFile([{
      capabilityId: 'briefing',
      directory: '/tmp/briefing',
      manifestPath: '/tmp/briefing/capability.manifest.ts',
      manifest: {
        id: 'briefing',
        version: 1,
        name: { 'zh-CN': '日报', 'en-US': 'Briefing' },
        agents: [{ id: 'briefing-lead', role: 'lead' }],
        windowEntries: [{
          id: 'briefing-poster',
          component: { module: './ui/page/BriefingPosterEntry.tsx', export: 'BriefingPosterEntry' }
        }]
      }
    }])
    const load = 'import('
    expect(content).toContain(
      `  "briefing.briefing-poster": () => ${load}"@capabilities/briefing/ui").then((module) => module.BriefingPosterEntry)`
    )
    expect(content).toContain('as const satisfies Readonly<Record<string, () => Promise<unknown>>>')
    expect(renderCapabilityWindowLoadersFile([])).toContain('export const capabilityWindowLoaders = {}')
  })
})

describe('source registry generation audit', () => {
  it('fails generation when catalog and provider disagree (run-now or readiness)', () => {
    const capability = {
      capabilityId: 'demo',
      directory: '/tmp/demo',
      manifestPath: '/tmp/demo/capability.manifest.ts',
      manifest: {
        id: 'demo',
        version: 1,
        name: { 'zh-CN': '示例', 'en-US': 'Demo' },
        agents: [{ id: 'demo-lead', role: 'lead' as const }],
        sources: [{
          sourceId: 's1',
          providerId: 'site',
          catalog: { sourceId: 's1', supportsRunNow: false, visibility: 'visible', readiness: 'live' },
          provider: { sourceId: 's1', providerId: 'site', readiness: 'live', visibility: 'visible', capabilities: { runNow: 'adapter' } }
        }]
      }
    }
    expect(() => auditCapabilitySources([capability] as never)).toThrow(/run-now-disagreement/u)
  })

  it('renders sourceRegistry projections in manifest order metadata', () => {
    const content = renderSourceRegistryFile([{
      capabilityId: 'demo',
      directory: '/tmp/demo',
      manifestPath: '/tmp/demo/capability.manifest.ts',
      manifest: {
        id: 'demo',
        version: 1,
        name: { 'zh-CN': '示例', 'en-US': 'Demo' },
        agents: [{ id: 'demo-lead', role: 'lead' }],
        sources: [
          { sourceId: 's2', providerId: 'site', catalogOrder: 2, providerOrder: 2, catalog: { sourceId: 's2' }, provider: { sourceId: 's2', providerId: 'site' } },
          { sourceId: 's1', providerId: 'site', catalogOrder: 1, providerOrder: 1, catalog: { sourceId: 's1' }, provider: { sourceId: 's1', providerId: 'site' } }
        ]
      }
    }])
    expect(content).toContain('export const sourceCatalogEntries')
    expect(content.indexOf('"s1"')).toBeLessThan(content.indexOf('"s2"'))
    expect(content).toContain('"site": [')
  })
})

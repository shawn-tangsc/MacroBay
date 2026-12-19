import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  buildCapabilityRegistry, CAPABILITY_REGISTRY_PATH, CAPABILITY_SETTINGS_LOADERS_PATH,
  CAPABILITY_SURFACE_LOADERS_PATH,
  discoverCapabilityManifests, generateCapabilityRegistry, renderCapabilityRegistryFile,
  renderCapabilitySettingsLoadersFile, renderCapabilitySurfaceLoadersFile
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
    const { capabilities, content, settingsLoadersContent, surfaceLoadersContent } = await buildCapabilityRegistry(process.cwd())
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
  })

  it('generator is idempotent: second run writes nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'capability-registry-test-'))
    try {
      const first = await generateCapabilityRegistry({ workspaceRoot: process.cwd(), outputDir: dir })
      expect(first.changed).toBe(true)
      const afterFirst = readFileSync(first.filePath, 'utf8')
      const loadersAfterFirst = readFileSync(join(dir, 'capabilitySettingsLoaders.ts'), 'utf8')
      const surfaceLoadersAfterFirst = readFileSync(join(dir, 'capabilitySurfaceLoaders.ts'), 'utf8')
      const second = await generateCapabilityRegistry({ workspaceRoot: process.cwd(), outputDir: dir })
      expect(second.changed).toBe(false)
      expect(readFileSync(first.filePath, 'utf8')).toBe(afterFirst)
      expect(readFileSync(join(dir, 'capabilitySettingsLoaders.ts'), 'utf8')).toBe(loadersAfterFirst)
      expect(readFileSync(join(dir, 'capabilitySurfaceLoaders.ts'), 'utf8')).toBe(surfaceLoadersAfterFirst)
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
        sources: [{ id: 's1', source: 'site', endpoint: '/x' }],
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
})

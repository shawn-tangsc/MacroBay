import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  buildCapabilityRegistry, CAPABILITY_REGISTRY_PATH, discoverCapabilityManifests,
  generateCapabilityRegistry, renderCapabilityRegistryFile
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
    expect(ids).not.toContain('shared-skills')
  })

  it('generated capabilityRegistry.ts matches the declarations read from manifests', async () => {
    const { capabilities, content } = await buildCapabilityRegistry(process.cwd())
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
  })

  it('generator is idempotent: second run writes nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'capability-registry-test-'))
    try {
      const first = await generateCapabilityRegistry({ workspaceRoot: process.cwd(), outputDir: dir })
      expect(first.changed).toBe(true)
      const afterFirst = readFileSync(first.filePath, 'utf8')
      const second = await generateCapabilityRegistry({ workspaceRoot: process.cwd(), outputDir: dir })
      expect(second.changed).toBe(false)
      expect(readFileSync(first.filePath, 'utf8')).toBe(afterFirst)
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
})

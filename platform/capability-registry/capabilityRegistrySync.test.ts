import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  buildCapabilityRegistry, CAPABILITY_REGISTRY_PATH, discoverCapabilityManifests,
  generateCapabilityRegistry
} from '@platform/capability-registry'

/**
 * G8：注册表一致——`capabilities/generated/capabilityRegistry.ts` 必须与「扫 manifest 得到的
 * 声明」一致；生成器幂等（重跑不变）；扫描只认 manifest，排除目录不报错。
 */
describe('G8 capability registry consistency guard', () => {
  it('discovers only event-watch and we-media; manifest-less/excluded dirs are skipped', async () => {
    const discovered = await discoverCapabilityManifests(process.cwd())
    expect(discovered.map((entry) => entry.capabilityId)).toEqual(['event-watch', 'we-media'])
  })

  it('generated capabilityRegistry.ts matches the declarations read from manifests', async () => {
    const { capabilities, content } = await buildCapabilityRegistry(process.cwd())
    const actual = readFileSync(join(process.cwd(), CAPABILITY_REGISTRY_PATH), 'utf8')
    expect(
      actual,
      '生成物与当前能力包 manifest 不一致，请运行 pnpm generate:capabilities'
    ).toBe(content)
    expect(content).toContain('export const capabilityRegistry = [')
    expect(content).toContain('load: () => import("../event-watch/capability.manifest")')
    expect(content).toContain('() => import("../event-watch/ui/calendar/MarketCalendarCard")')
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
})

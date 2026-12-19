import { describe, expect, it } from 'vitest'

import { filesUnder, importSpecifiers, readScanned } from '@platform/product-registry/boundaryScan'
import { discoverCapabilityManifests } from './scan'
import { findCapabilityDependencyCycles, validateCapabilityManifests } from './validate'

/** G7：能力依赖无环，且能力包清单能通过声明校验。 */
describe('G7 capability dependency cycle guard', () => {
  it('the real workspace has no dependency cycle and passes manifest validation', async () => {
    const discovered = await discoverCapabilityManifests(process.cwd())
    expect(discovered.length).toBeGreaterThan(0)
    const edges = new Map(discovered.map((entry) => [
      entry.capabilityId,
      (entry.manifest.dependsOn ?? []).filter((dep) => discovered.some((candidate) => candidate.capabilityId === dep))
    ]))
    expect(findCapabilityDependencyCycles(edges)).toEqual([])
    expect(() => validateCapabilityManifests(discovered, { workspaceRoot: process.cwd() })).not.toThrow()
  })

  it('reports a synthetic cycle with the complete path', () => {
    const cycles = findCapabilityDependencyCycles(new Map([
      ['a', ['b']], ['b', ['c']], ['c', ['a']]
    ]))
    expect(cycles).toEqual([['a', 'b', 'c', 'a']])
  })
})

/**
 * G7 的源码边：能力 A 源码 import 能力 B 的公开入口，B 必须在 A 的 dependsOn 里。
 * 只认已发现的能力包；data-sources / shared-contracts / settings-hub 等底座或共享件不算。
 */
function capabilityImportDependencyViolations(
  entries: readonly Readonly<{ capabilityId: string; directory: string; dependsOn: readonly string[] }>[],
  filesByCapability: Readonly<Record<string, readonly { path: string; source: string }[]>>,
  legacyAllowed: Readonly<Record<string, readonly string[]>> = {}
): string[] {
  const known = new Set(entries.map(entry => entry.capabilityId))
  const violations: string[] = []
  for (const entry of entries) {
    for (const file of filesByCapability[entry.capabilityId] ?? []) {
      for (const { line, specifier } of importSpecifiers(file.source)) {
        const match = /^@capabilities\/([a-z0-9-]+)(?:\/|$)/u.exec(specifier)
        if (match === null) continue
        const target = match[1]!
        if (target === entry.capabilityId || !known.has(target)) continue
        if ((legacyAllowed[entry.capabilityId] ?? []).includes(target)) continue
        if (!entry.dependsOn.includes(target)) {
          violations.push(`${file.path}:${line} imports @capabilities/${target}，但 ${entry.capabilityId} 的 dependsOn 没声明 ${target}`)
        }
      }
    }
  }
  return violations
}

/**
 * 迁移期已存在的跨能力 import 欠账（多线并行搬入，尚未补 dependsOn；部分成环，需在 A9/B4
 * 归位前清掉）。新增的 import 不在表内，缺声明即红；8 个能力包之间这 17 条边是当前存量。
 */
const LEGACY_UNDECLARED_DEPENDENCIES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  briefing: Object.freeze(['derivatives', 'event-watch', 'funds-ledger', 'intelligence', 'macro-research', 'market-watch', 'sentiment']),
  derivatives: Object.freeze(['briefing']),
  'event-watch': Object.freeze(['briefing', 'intelligence', 'macro-research']),
  'market-watch': Object.freeze(['briefing', 'derivatives', 'intelligence', 'macro-research']),
  sentiment: Object.freeze(['briefing', 'event-watch'])
})

describe('G7 源码依赖声明守卫', () => {
  it('每个能力包从别包公开入口 import 时，目标必须在 dependsOn 里', async () => {
    const discovered = await discoverCapabilityManifests(process.cwd())
    const filesByCapability: Record<string, readonly { path: string; source: string }[]> = {}
    for (const entry of discovered) {
      filesByCapability[entry.capabilityId] = readScanned(filesUnder(entry.directory))
    }
    const entries = discovered.map(entry => ({
      capabilityId: entry.capabilityId,
      directory: entry.directory,
      dependsOn: entry.manifest.dependsOn ?? []
    }))
    expect(capabilityImportDependencyViolations(entries, filesByCapability, LEGACY_UNDECLARED_DEPENDENCIES)).toEqual([])
  })

  it('反向跑红：缺 dependsOn 判违规，声明了就不判', () => {
    const entries = [
      { capabilityId: 'alpha', directory: '/tmp/alpha', dependsOn: [] as string[] },
      { capabilityId: 'beta', directory: '/tmp/beta', dependsOn: [] as string[] }
    ]
    const files = {
      alpha: [{ path: 'capabilities/alpha/a.ts', source: "import { x } from '@capabilities/beta'\n" }]
    }
    expect(capabilityImportDependencyViolations(entries, files)).toEqual([
      'capabilities/alpha/a.ts:1 imports @capabilities/beta，但 alpha 的 dependsOn 没声明 beta'
    ])
    expect(capabilityImportDependencyViolations(
      entries.map(entry => entry.capabilityId === 'alpha' ? { ...entry, dependsOn: ['beta'] } : entry),
      files
    )).toEqual([])
  })
})

import { describe, expect, it } from 'vitest'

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

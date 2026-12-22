import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { GATE_SCAN_ROOTS } from './gate-scan-roots.mts'

const REQUIRED_GATES = [
  'check-hex-color',
  'check-danger-color',
  'check-font-size-literals',
  'check-font-weight',
  'check-body-prose',
  'check-undefined-token',
  'check-tab-role',
  'check-role-switch',
  'check-async-initial-state',
  'check-state-content-ternary'
] as const

describe('every directory-scanning gate still covers capabilities', () => {
  it('has exactly the ten gate root sets and each includes capabilities', () => {
    expect(Object.keys(GATE_SCAN_ROOTS).sort()).toEqual([...REQUIRED_GATES].sort())
    for (const [gate, roots] of Object.entries(GATE_SCAN_ROOTS)) {
      expect(roots, gate).toContain('capabilities')
    }
  })

  it('each gate script reads its roots from the shared map', () => {
    for (const gate of REQUIRED_GATES) {
      const source = readFileSync(join(process.cwd(), 'scripts', `${gate}.mts`), 'utf8')
      expect(source, gate).toContain("from './gate-scan-roots.mts'")
      expect(source, gate).toContain(`GATE_SCAN_ROOTS['${gate}']`)
    }
  })
})

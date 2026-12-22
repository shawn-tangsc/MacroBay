import { describe, expect, it } from 'vitest'

import { compareGoldenFixture, compareGoldenMessages } from './goldenConformance'

const fixture = {
  identity: { capabilityId: 'demo', analysisKind: 'market', analysisId: 'demo' },
  input: {},
  expected: {
    messages: [
      { role: 'system', content: 'a\nb' },
      { role: 'user', content: '{"x":1}' }
    ],
    validateOutput: [
      { name: 'accepted', raw: '{}', verdict: { ok: true, output: {} } },
      { name: 'rejected', raw: 'x', verdict: { ok: false, errorCode: 'bad' } }
    ],
    snapshot: { id: 's1', snapshotHash: 'h1', fields: { facts: [] } },
    persistence: { summary: { id: 'as-1' } }
  }
} as const

describe('golden conformance helper', () => {
  it('reports exact message byte equality and line diffs', () => {
    expect(compareGoldenMessages(
      [{ role: 'system', content: 'a\nb' }, { role: 'user', content: '{"x":1}' }],
      fixture.expected.messages
    )).toMatchObject({ exact: true, userPayloadEqual: true, systemEqual: true, removedSystemLines: [], addedSystemLines: [] })

    const diff = compareGoldenMessages(
      [{ role: 'system', content: 'a\nc' }, { role: 'user', content: '{"x":2}' }],
      fixture.expected.messages
    )
    expect(diff).toMatchObject({ exact: false, userPayloadEqual: false, systemEqual: false })
    expect(diff.removedSystemLines).toEqual(['b'])
    expect(diff.addedSystemLines).toEqual(['c'])
  })

  it('compares all four golden sections through a harness', async () => {
    const report = await compareGoldenFixture(fixture, {
      messages: async () => [
        { role: 'system', content: 'a\nb' },
        { role: 'user', content: '{"x":1}' }
      ],
      validateOutput: async raw => raw === '{}'
        ? { ok: true, output: {} }
        : { ok: false, errorCode: 'bad' },
      snapshot: async () => fixture.expected.snapshot,
      persistence: async () => fixture.expected.persistence
    })
    expect(report.messages.exact).toBe(true)
    expect(report.validateOutput).toEqual([
      { name: 'accepted', equal: true },
      { name: 'rejected', equal: true }
    ])
    expect(report.snapshot).toEqual({ checked: true, equal: true })
    expect(report.persistence).toEqual({ checked: true, equal: true })
  })
})

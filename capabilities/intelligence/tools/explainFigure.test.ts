import { describe, expect, it } from 'vitest'

import { provenanceMethods } from '@platform/ai/analysis-run/contracts/provenanceContracts'
import { traceabilityFamiliesOwnedHere } from '@platform/ai/analysis-run/provenance/traceabilityCatalog'
import { explainFigureTool, handleExplainFigure } from './explainFigure'

describe('explain_figure capability tool', () => {
  it('declares a read-only tool with no temporal boundary and no product id in its handler key', () => {
    expect(explainFigureTool).toMatchObject({
      readOnly: true,
      requiresTemporalBoundary: false,
      requiresApproval: 'never',
      schemaVersion: 1,
      timeoutMs: 5_000,
      handlerKey: 'explain-figure'
    })
    expect(explainFigureTool.inputSchema).toMatchObject({ type: 'object', additionalProperties: false })
    expect(explainFigureTool.description).toContain('现读')
    expect(explainFigureTool.description).toContain('不在这一侧')
  })

  it('answers the index without arguments and refuses unknown families instead of guessing', async () => {
    const index = await handleExplainFigure({})
    expect(index).toMatchObject({ state: 'available', notOnThisSide: expect.any(Array) })
    expect((index as { families: readonly string[] }).families).toEqual([...traceabilityFamiliesOwnedHere])
    expect((index as { index: string }).index).toContain(provenanceMethods.explainFigure)

    await expect(handleExplainFigure({ family: 'moon-phase' })).resolves.toMatchObject({
      state: 'unavailable',
      family: 'moon-phase',
      reason: 'unknown-family'
    })
    await expect(handleExplainFigure({ family: 'not a family' })).resolves.toMatchObject({
      state: 'unavailable',
      reason: 'unknown-family'
    })
    await expect(handleExplainFigure('not-an-object')).resolves.toMatchObject({
      state: 'unavailable',
      reason: 'unknown-family'
    })
  })
})

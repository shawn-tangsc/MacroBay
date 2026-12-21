import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { configuredProviderRegistry } from '@capabilities/data-sources/browser'
import {providerSites } from '@capabilities/data-sources'
import { providerSourceItems } from '@capabilities/generated/sourceRegistry'

/**
 * 拆分回归：`providerDefinitions` 是拆分前整表的规范 JSON 快照。
 * 2026-12-18 这把「站点表 + 源项清单」拆开后，拼回来的结果必须逐项相等。
 */
const providerDefinitions = configuredProviderRegistry().providerDefinitions
const PRE_SPLIT_CANONICAL_SHA256 = '1c33c9b3fdea44b8450ade25426506bf6d74dfe2c9d523c89310a27ad506d3c4'

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort()
      .map((key) => [key, canonical((value as Record<string, unknown>)[key])]))
  }
  return value
}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')
}

describe('providerDefinitions split preserves every provider and source', () => {
  it('round-trips to the pre-split table', () => {
    expect(hash(providerDefinitions)).toBe(PRE_SPLIT_CANONICAL_SHA256)
  })

  it('keeps sites free of sources and every source attached to its site', () => {
    expect(providerSites.every((site) => !('sources' in site))).toBe(true)
    expect(providerDefinitions.map((provider) => provider.providerId)).toEqual(providerSites.map((site) => site.providerId))
    for (const provider of providerDefinitions) {
      expect(provider.sources).toHaveLength(providerSourceItems[provider.providerId]?.length ?? 0)
      expect(provider.sources.every((source) => source.providerId === provider.providerId)).toBe(true)
    }
  })
})

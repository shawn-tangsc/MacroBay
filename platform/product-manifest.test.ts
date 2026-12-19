import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  productKnownAgents,
  resolveDefaultAgentId,
  summarizeProductManifests,
  type ProductAgentToolRegistration,
  type ProductCapabilityAgentSource,
  type ProductManifest
} from './product-manifest'

describe('ProductManifest productAgentTools', () => {
  it('supports productAgentTools registrations with schema, timeout, read-only, and temporal-boundary fields', () => {
    const registration: ProductAgentToolRegistration = {
      toolName: 'market_intelligence.query_sentiment_snapshot',
      productId: 'market-intelligence',
      handlerId: 'market-intelligence.query-sentiment-snapshot',
      inputSchema: {
        type: 'object',
        properties: {
          asOf: { type: 'string', format: 'date-time' },
          symbol: { type: 'string' }
        },
        required: ['asOf', 'symbol']
      },
      outputSchema: {
        type: 'object',
        properties: {
          sentiment: { type: 'string' }
        }
      },
      schemaVersion: 1,
      description: 'Query sentiment snapshot at a historical decision time.',
      readOnly: true,
      requiresTemporalBoundary: true,
      timeoutMs: 15_000,
      maxOutputBytes: 65_536,
      requiresApproval: 'never'
    }

    const manifest: ProductManifest = {
      id: 'market-intelligence',
      name: { 'zh-CN': 'Market Intelligence', 'en-US': 'Market Intelligence' },
      version: '0.1.0',
      routes: [],
      navigation: [],
      settingsSections: [],
      serviceRoutes: [],
      tools: [],
      skills: [],
      agents: [],
      workflows: [],
      policies: [],
      evaluations: [],
      jobHandlers: [],
      migrations: [],
      productAgentTools: [registration]
    }

    expect(manifest.productAgentTools).toHaveLength(1)
    expect(manifest.productAgentTools?.[0]).toMatchObject({
      toolName: 'market_intelligence.query_sentiment_snapshot',
      readOnly: true,
      requiresTemporalBoundary: true,
      timeoutMs: 15_000,
      requiresApproval: 'never'
    })
  })

  it('allows manifests without productAgentTools', () => {
    const manifest: ProductManifest = {
      id: 'generic-product',
      name: { 'zh-CN': 'Generic Product', 'en-US': 'Generic Product' },
      version: '0.1.0',
      routes: [],
      navigation: [],
      settingsSections: [],
      serviceRoutes: [],
      tools: [],
      skills: [],
      agents: [],
      workflows: [],
      policies: [],
      evaluations: [],
      jobHandlers: [],
      migrations: []
    }

    expect(manifest.productAgentTools).toBeUndefined()
  })
})

describe('platform product boundary', () => {
  it('keeps the reusable desktop main process independent from product modules', () => {
    const desktopMain = readFileSync(resolve(process.cwd(), 'platform/desktop/main/app.ts'), 'utf8')

    expect(desktopMain).not.toContain("../../../products")
    expect(desktopMain).not.toContain('@products/')
  })
})

describe('resolveDefaultAgentId', () => {
  const manifest = (
    agents: ProductManifest['agents'],
    capabilities?: readonly string[]
  ): ProductManifest => ({
    id: 'demo-product',
    name: 'Demo',
    version: '1.0.0',
    description: '',
    routes: [],
    navigation: [],
    settingsSections: [],
    serviceRoutes: [],
    tools: [],
    skills: [],
    agents,
    workflows: [],
    policies: [],
    evaluations: [],
    jobHandlers: [],
    ...(capabilities === undefined ? {} : { capabilities })
  } as unknown as ProductManifest)

  it('returns the single agent marked isDefault', () => {
    expect(resolveDefaultAgentId([manifest([
      { id: 'a', title: 'A' },
      { id: 'b', title: 'B', isDefault: true }
    ])])).toBe('b')
  })

  it('returns undefined when nothing is marked, instead of picking the first', () => {
    // 「没有默认」必须与「有默认」分开：挑第一个会让默认取决于遍历顺序，换一次清单就换人。
    expect(resolveDefaultAgentId([manifest([{ id: 'a', title: 'A' }])])).toBeUndefined()
  })

  it('returns undefined when two are marked — that is a misconfiguration, not a tie to break', () => {
    expect(resolveDefaultAgentId([manifest([
      { id: 'a', title: 'A', isDefault: true },
      { id: 'b', title: 'B', isDefault: true }
    ])])).toBeUndefined()
  })
})

describe('productKnownAgents（C3b-1 统一名册）', () => {
  const registry: readonly ProductCapabilityAgentSource[] = [
    {
      id: 'cap-a',
      declaration: {
        agents: [
          {
            id: 'lead-a',
            title: { 'zh-CN': '甲', 'en-US': 'A' },
            roleTitle: { 'zh-CN': '甲台', 'en-US': 'Desk A' },
            description: '甲的说明'
          },
          {
            id: 'deputy-a',
            title: { 'zh-CN': '乙', 'en-US': 'B' },
            displayTitle: '乙 · 取证',
            description: '乙的说明'
          }
        ]
      }
    },
    {
      id: 'cap-b',
      declaration: {
        agents: [{ id: 'lead-b', title: { 'zh-CN': '丙', 'en-US': 'C' } }]
      }
    }
  ]
  const manifest = (
    agents: ProductManifest['agents'],
    capabilities: readonly string[]
  ): ProductManifest => ({
    id: 'demo-product',
    name: { 'zh-CN': '演示', 'en-US': 'Demo' },
    version: '1.0.0',
    routes: [],
    navigation: [],
    settingsSections: [],
    serviceRoutes: [],
    tools: [],
    skills: [],
    agents,
    capabilities,
    workflows: [],
    policies: [],
    evaluations: [],
    jobHandlers: [],
    migrations: []
  } as unknown as ProductManifest)

  it('合并 manifest.agents 与已启用能力包的 agents，并按 id 去重（manifest 优先）', () => {
    const product = manifest([
      { id: 'product-agent', title: '产品级', isDefault: true },
      { id: 'lead-a', title: '旧副本' }
    ], ['cap-a'])

    const known = productKnownAgents(product, registry)

    expect(known.map((agent) => agent.id)).toEqual(['product-agent', 'lead-a', 'deputy-a'])
    expect(known[1]).toMatchObject({ id: 'lead-a', title: '旧副本' })
    expect(known[2]).toMatchObject({ id: 'deputy-a', title: '乙 · 取证', description: '乙的说明' })
  })

  it('未在 capabilities 声明的能力包不进入名册', () => {
    const product = manifest([], ['cap-a'])

    expect(productKnownAgents(product, registry).map((agent) => agent.id)).toEqual(['lead-a', 'deputy-a'])
  })

  it('能力包里带岗位名的 agent 显示成「名 · 岗」', () => {
    const product = manifest([], ['cap-a'])

    expect(productKnownAgents(product, registry)[0]).toMatchObject({ id: 'lead-a', title: '甲 · 甲台' })
  })

  it('registry 少一个 agent → 名册与 agentCount 各少 1', () => {
    const product = manifest([], ['cap-a'])
    const reduced: readonly ProductCapabilityAgentSource[] = [{
      ...registry[0]!,
      declaration: { agents: registry[0]!.declaration.agents.slice(0, 1) }
    }]

    expect(productKnownAgents(product, registry)).toHaveLength(2)
    expect(productKnownAgents(product, reduced)).toHaveLength(1)
    expect(summarizeProductManifests([product], registry)[0]?.agentCount).toBe(2)
    expect(summarizeProductManifests([product], reduced)[0]?.agentCount).toBe(1)
  })

  it('resolveDefaultAgentId 仍只看 manifest.agents 的 isDefault，能力包 agent 不当频道默认', () => {
    const product = manifest([{ id: 'product-agent', title: '产品级', isDefault: true }], ['cap-a'])

    expect(resolveDefaultAgentId([product])).toBe('product-agent')
  })
})

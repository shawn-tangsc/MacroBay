import { describe, expect, it } from 'vitest'
import type { IntelligenceAgentCapability } from '@platform/ai/product-tools/capabilityTypes'

import { intelligenceAgentCapabilities } from './capabilityCatalog'
import { allIntelligenceAgentCapabilities, capabilityAgentToolCapabilities } from './capabilityToolCatalog'
import { marketIntelligenceProductAgentTools } from '../productAgentTools'

describe('intelligence agent capability catalog', () => {
  it('keeps only the tool not yet declared by capability manifests', () => {
    // 其余工具已由能力 manifest 的 `entrypoints[].tool` 声明并经生成物 capabilityTools 注册，
    // 产品旧目录只留 get_agent_roster 一个尚未迁声明的工具。
    expect(intelligenceAgentCapabilities).toHaveLength(1)
    expect(new Set(intelligenceAgentCapabilities.map((capability) => capability.id)).size).toBe(1)
    expect(new Set(intelligenceAgentCapabilities.map((capability) => capability.handlerId)).size).toBe(1)
    expect(intelligenceAgentCapabilities.map((capability) => capability.id).sort()).toEqual([
      'get_agent_roster'
    ])
    expect(intelligenceAgentCapabilities.every((capability) => capability.kind === 'read')).toBe(true)
  })

  it('keeps capability-declared tools in the combined agent view', () => {
    const expected = [
      'configure_cross_asset_interface',
      'configure_intelligence_source',
      'configure_translation',
      'describe_intelligence_capabilities',
      'explain_figure',
      'get_calendar_state',
      'get_capital_conditions_snapshot',
      'get_cross_asset_snapshot',
      'get_daily_pulse',
      'get_dashboard_feed_status',
      'get_evidence_excerpt',
      'get_fear_greed_snapshot',
      'get_funding_rate_history',
      'get_intelligence_timeline',
      'get_latest_conclusion',
      'get_macro_market_snapshot',
      'get_macro_rates_snapshot',
      'get_market_analysis_context',
      'get_market_divergence',
      'get_news_material',
      'get_news_sentiment_item',
      'get_open_interest_history',
      'get_operations_health',
      'get_policy_path',
      'get_price_candles',
      'get_sentiment_options_card',
      'get_source_detail',
      'get_source_health',
      'get_square_hot_topics',
      'get_translation_status',
      'list_intelligence_sources',
      'operate_intelligence_source',
      'operate_macro_calendar',
      'query_impact_timeline',
      'query_macro_calendar',
      'query_news_sentiment',
      'query_related_events',
      'query_sentiment_series',
      'query_sentiment_snapshot',
      'request_source_credential',
      'search_release_value'
    ]
    expect(capabilityAgentToolCapabilities.map((capability) => capability.id).sort()).toEqual(expected)
    expect(allIntelligenceAgentCapabilities).toHaveLength(42)
    expect(capabilityAgentToolCapabilities.every((capability) =>
      capability.kind === 'read' || capability.kind === 'write')).toBe(true)
  })

  it('gives every capability a bilingual title, a model-facing description, and strict input', () => {
    for (const capability of intelligenceAgentCapabilities) {
      expect(capability.title['zh-CN'].trim().length).toBeGreaterThan(0)
      expect(capability.title['en-US'].trim().length).toBeGreaterThan(0)
      expect(capability.description.trim().length).toBeGreaterThan(20)
      expect(capability.inputSchema).toMatchObject({ type: 'object', additionalProperties: false })
      expect(capability.outputSchema).toMatchObject({ type: 'object' })
    }
  })

  it('keeps read timeouts within 5–10 s, write timeouts within 10–15 s, and output caps at 64 KiB', () => {
    for (const capability of intelligenceAgentCapabilities as readonly IntelligenceAgentCapability[]) {
      if (capability.kind === 'write') {
        expect(capability.timeoutMs).toBeGreaterThanOrEqual(10_000)
        expect(capability.timeoutMs).toBeLessThanOrEqual(15_000)
      } else {
        expect(capability.timeoutMs).toBeGreaterThanOrEqual(5_000)
        expect(capability.timeoutMs).toBeLessThanOrEqual(10_000)
      }
      expect(capability.maxOutputBytes).toBe(64 * 1024)
    }
  })

  it('restores the original 10 s timeout for the four query adapters', () => {
    const timeoutFor = (id: string) =>
      [...intelligenceAgentCapabilities, ...capabilityAgentToolCapabilities]
        .find((capability) => capability.id === id)?.timeoutMs

    for (const id of [
      'query_sentiment_snapshot',
      'query_sentiment_series',
      'query_related_events',
      'query_impact_timeline'
    ]) {
      expect(timeoutFor(id), id).toBe(10_000)
    }
  })

  it('declares a strict source-detail output schema with the health and runtime projections', () => {
    const capability = capabilityAgentToolCapabilities.find((entry) => entry.id === 'get_source_detail')
    const schema = capability?.outputSchema as {
      additionalProperties?: boolean
      properties: {
        source: {
          additionalProperties?: boolean
          properties: Record<string, { additionalProperties?: boolean; properties?: Record<string, unknown> }>
        }
      }
    }

    expect(schema).toMatchObject({ type: 'object', additionalProperties: false })
    expect(schema.properties.source).toMatchObject({ additionalProperties: false })
    expect(schema.properties.source.properties.health).toMatchObject({
      type: 'object',
      additionalProperties: false
    })
    expect(Object.keys(schema.properties.source.properties.health.properties ?? {}).sort()).toEqual([
      'collectionGap',
      'connectivityStatus',
      'consecutiveFailures',
      'lastFailureAt',
      'lastSuccessAt',
      'runtimeStatus'
    ])
    expect(schema.properties.source.properties.runtime).toMatchObject({
      type: 'object',
      additionalProperties: false
    })
    expect(Object.keys(schema.properties.source.properties.runtime.properties ?? {}).sort()).toEqual([
      'desiredState',
      'pollingIntervalSec',
      'schedule'
    ])
  })

  it('exposes every capability through the derived manifest', () => {
    const manifestTools = marketIntelligenceProductAgentTools
    expect(manifestTools).toHaveLength(intelligenceAgentCapabilities.length)
    expect(manifestTools.map((tool) => tool.toolName)).toEqual(
      intelligenceAgentCapabilities.map((capability) => capability.id)
    )
    expect(manifestTools.map((tool) => tool.handlerId)).toEqual(
      intelligenceAgentCapabilities.map((capability) => capability.handlerId)
    )
  })

  it('carries capability titles into the derived manifest so the editor can label tools', () => {
    const manifestTools = marketIntelligenceProductAgentTools
    expect(manifestTools.map((tool) => tool.title)).toEqual(
      intelligenceAgentCapabilities.map((capability) => capability.title)
    )
  })
})

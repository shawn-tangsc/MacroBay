import { describe, expect, it } from 'vitest'

import { buildPlatformCapabilityCatalog } from '@platform/ai/product-tools'
import { validateCapabilityInput } from '@platform/ai/product-tools/strictInputGuard'

/**
 * 守卫：**声明能调的，必须真能调通。**
 *
 * 起因（2026-12-05）：`get_sentiment_options_card` 的 handler 要求 `timeZone`，
 * 而暴露出去的 `inputSchema` 只声明了 `asOf` 且 `additionalProperties: false`——
 * 按 schema 构造的请求永远调不通，补上时区又被拒。这类「schema 与实现对不上」
 * 以前没有任何东西会红。
 *
 * 三条判据（都能机械判）：
 * 1. `required` 里每一项都必须在 `properties` 里声明（自相矛盾的 schema 构造不出入参）；
 * 2. 用 schema 声明的 `required` 拼一个最小合法入参，`validateCapabilityInput` 必须接受；
 * 3. `additionalProperties` 只能是 `false`（不许放宽成接受任意字段）。
 */
const intelligenceAgentCapabilities = buildPlatformCapabilityCatalog({ productId: 'market-intelligence' })

type SchemaLike = Record<string, unknown>

function minimalValueFor(schema: SchemaLike, key: string): unknown {
  const properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>
  const property = properties[key] ?? {}
  if (Array.isArray(property.enum) && property.enum.length > 0) return property.enum[0]
  if (property.type === 'integer' || property.type === 'number') return 1
  if (property.type === 'boolean') return false
  if (property.type === 'array') return []
  if (property.type === 'object') return {}
  if (property.format === 'date-time') return '2026-12-05T00:00:00.000Z'
  return 'x'
}

const reads = intelligenceAgentCapabilities.filter((capability) => capability.kind === 'read' || capability.kind === 'discovery')

describe('能力 schema 与实现必须自洽', () => {
  it('required 的每一项都在 properties 里声明', () => {
    for (const capability of intelligenceAgentCapabilities) {
      const schema = capability.inputSchema as SchemaLike
      const required = (schema.required ?? []) as string[]
      const properties = Object.keys((schema.properties ?? {}) as Record<string, unknown>)
      for (const key of required) {
        expect(properties, `${capability.id} 要求了未声明的字段 ${key}`).toContain(key)
      }
    }
  })

  it('用 schema 声明拼出的最小入参，输入校验必须接受（声明能调的必须真能调通）', () => {
    for (const capability of reads) {
      const schema = capability.inputSchema as SchemaLike
      const required = (schema.required ?? []) as string[]
      const input = Object.fromEntries(required.map((key) => [key, minimalValueFor(schema, key)]))
      const result = validateCapabilityInput(input, capability.inputSchema)
      expect(result.ok, `${capability.id}: ${JSON.stringify(input)} 被自己的 schema 拒了`).toBe(true)
    }
  })

  it('additionalProperties 一律 false（不许放宽成接受任意字段）', () => {
    for (const capability of intelligenceAgentCapabilities) {
      expect((capability.inputSchema as SchemaLike).additionalProperties, capability.id).toBe(false)
    }
  })
})

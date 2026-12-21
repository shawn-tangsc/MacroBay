import { describe, expect, it } from 'vitest'

import { intelligenceAgentCapabilities } from './capabilityCatalog'
import { validateCapabilityInput } from '@platform/ai/product-tools/strictInputGuard'
import { toManifestRegistrations } from '@platform/ai/product-tools/toManifestRegistrations'
import { intelligenceWriteActionRules } from './writeCapabilitySchemas'

const WRITE_CAPABILITY_IDS = [
  'configure_intelligence_source',
  'operate_intelligence_source',
  'configure_translation'
] as const

const HANDOFF_CAPABILITY_ID = 'request_source_credential'

/**
 * 目录用 id 字符串查：`intelligenceAgentCapabilities` 是 `as const`，直接建 Map 会得到
 * 「键是 id 联合」的 Map，测试里按变量查就编不过。这里显式声明键空间为 `string`，
 * 值仍是目录里那一项的真实类型。
 */
const capabilityById: ReadonlyMap<string, (typeof intelligenceAgentCapabilities)[number]> = new Map(
  intelligenceAgentCapabilities.map((capability) => [capability.id, capability])
)

function validate(capabilityId: string, input: unknown) {
  const capability = capabilityById.get(capabilityId)
  if (!capability) throw new Error(`Unknown capability: ${capabilityId}`)
  const actionRules = intelligenceWriteActionRules[capabilityId]
  return validateCapabilityInput(input, capability.inputSchema, actionRules)
}

describe('write capability catalog', () => {
  it('adds three write tools and one handoff to the read surface', () => {
    expect(intelligenceAgentCapabilities).toHaveLength(6)
    expect(intelligenceAgentCapabilities.filter((capability) => capability.kind === 'write')).toHaveLength(3)
    expect(intelligenceAgentCapabilities.filter((capability) => capability.kind === 'handoff')).toHaveLength(1)
    // 2 条只读工具留在产品 catalog；其余只读/发现/写工具改由能力 manifest 声明（方案 A），见 capabilityToolCatalog。
    expect(intelligenceAgentCapabilities.filter((capability) => capability.kind === 'read')).toHaveLength(2)
    expect(intelligenceAgentCapabilities.filter((capability) => capability.kind === 'discovery')).toHaveLength(0)
    expect(intelligenceAgentCapabilities.map((capability) => capability.id)).toEqual(
      expect.arrayContaining([...WRITE_CAPABILITY_IDS, HANDOFF_CAPABILITY_ID])
    )
  })

  it('declares the expected domain for each write tool', () => {
    const domainOf = (id: string) => capabilityById.get(id)?.domain
    expect(domainOf('configure_intelligence_source')).toBe('source-config')
    expect(domainOf('operate_intelligence_source')).toBe('operations')
    expect(domainOf('configure_translation')).toBe('translation')
    expect(domainOf(HANDOFF_CAPABILITY_ID)).toBe('source-config')
  })

  it('keeps every write schema strict, described, and bounded by a 10–15 s timeout', () => {
    for (const id of WRITE_CAPABILITY_IDS) {
      const capability = capabilityById.get(id)
      expect(capability, id).toBeDefined()
      expect(capability!.inputSchema).toMatchObject({ type: 'object', additionalProperties: false })
      expect(capability!.description.trim().length).toBeGreaterThan(40)
      expect(capability!.timeoutMs).toBeGreaterThanOrEqual(10_000)
      expect(capability!.timeoutMs).toBeLessThanOrEqual(15_000)
      expect(capability!.maxOutputBytes).toBe(64 * 1024)
    }
  })

  it('declares one action rule set per write capability, keyed by the schema enum', () => {
    for (const id of WRITE_CAPABILITY_IDS) {
      const capability = capabilityById.get(id)!
      const rules = intelligenceWriteActionRules[id]
      expect(rules, id).toBeDefined()
      const properties = capability.inputSchema.properties as Record<string, { enum?: readonly string[] }>
      expect(Object.keys(rules).sort()).toEqual([...(properties.action.enum ?? [])].sort())
    }
    expect(Object.keys(intelligenceWriteActionRules).sort()).toEqual([...WRITE_CAPABILITY_IDS].sort())
  })

  it('never lets save-profile change enabled, credentials, or free-form source config', () => {
    expect(
      validate('configure_intelligence_source', {
        action: 'save-profile',
        sourceId: 'coingecko-trending',
        enabled: true
      })
    ).toMatchObject({ ok: false, code: 'invalid-action-fields' })

    expect(
      validate('configure_intelligence_source', {
        action: 'save-profile',
        sourceId: 'coingecko-trending',
        credentialRef: 'stored-credential'
      })
    ).toMatchObject({ ok: false, code: 'invalid-action-fields' })

    expect(
      validate('configure_intelligence_source', {
        action: 'save-profile',
        sourceId: 'coingecko-trending',
        sourceSpecificConfigJson: '{}'
      })
    ).toMatchObject({ ok: false, code: 'unexpected-property' })
  })

  it('does not advertise the frozen profile fields as writable in its description', () => {
    // C10：写入口撤了，描述若还按旧的写，模型会照描述去填——描述与 schema 是同一条事实。
    const capability = capabilityById.get('configure_intelligence_source')!
    for (const term of ['范围策略', '原始归档', '保留策略', '保留模式', '解析器升级']) {
      expect(capability.description).not.toContain(term)
    }
    // 但要说清字段还在：这是「冻结写入口」，不是「删字段」。
    expect(capability.description).toContain('字段与既有值保留')
  })

  it('requires sourceId on save-profile instead of letting the handler discover it', () => {
    expect(
      validate('configure_intelligence_source', {
        action: 'save-profile',
        collectionPreset: 'frequent'
      })
    ).toMatchObject({ ok: false, code: 'missing-property' })
  })

  it('requires at least one settings field on save-settings so an empty patch never reaches the handler', () => {
    expect(validate('configure_translation', { action: 'save-settings' })).toMatchObject({
      ok: false,
      code: 'invalid-action-fields'
    })

    expect(
      validate('configure_translation', { action: 'save-settings', targetLocale: 'zh-CN' })
    ).toEqual({ ok: true })
  })

  it('declares every identifier an action handler needs as required', () => {
    const identifierActions: ReadonlyArray<readonly [string, string, string]> = [
      ['configure_intelligence_source', 'save-profile', 'sourceId'],
      ['configure_intelligence_source', 'set-enabled', 'sourceId'],
      ['operate_intelligence_source', 'run-now', 'sourceId'],
      ['operate_intelligence_source', 'test-connection', 'sourceId'],
      ['operate_intelligence_source', 'retry-assessment', 'itemId']
    ]

    for (const [capabilityId, action, identifier] of identifierActions) {
      const rule = intelligenceWriteActionRules[capabilityId]?.[action]
      // 规则有两档：纯字段数组，或 { fields, required?, anyOfRequired? }。`Array.isArray` 对
      // `readonly string[]` 不做否定收窄，所以按「有没有 fields」判别，两种形状都还是真实类型。
      const required = rule && !Array.isArray(rule) && 'fields' in rule ? (rule.required ?? []) : []
      expect(required, `${capabilityId}.${action} must require ${identifier}`).toContain(identifier)
    }
  })

  it('accepts a profile patch made only of the declared per-source settings', () => {
    expect(
      validate('configure_intelligence_source', {
        action: 'save-profile',
        sourceId: 'coingecko-trending',
        collectionPreset: 'frequent',
        monitoredSymbols: ['BTCUSDT']
      })
    ).toEqual({ ok: true })
  })

  it('accepts every declared write action with its own fields', () => {
    const samples: ReadonlyArray<readonly [string, unknown]> = [
      ['configure_intelligence_source', { action: 'set-enabled', sourceId: 'coingecko-trending', enabled: true }],
      ['operate_intelligence_source', { action: 'run-now', sourceId: 'coingecko-trending' }],
      ['operate_intelligence_source', { action: 'test-connection', sourceId: 'coingecko-trending' }],
      ['operate_intelligence_source', { action: 'retry-assessment', itemId: 'item-1' }],
      ['configure_translation', { action: 'save-settings', autoTranslateEnabled: true, targetLocale: 'zh-CN' }],
      ['configure_translation', { action: 'queue-missing', itemIds: ['item-1'] }],
      ['configure_translation', { action: 'retry-failed', targetLocale: 'en-US' }]
    ]

    for (const [capabilityId, input] of samples) {
      expect(validate(capabilityId, input), `${capabilityId} ${JSON.stringify(input)}`).toEqual({ ok: true })
    }
  })

  it('derives manifest approval rules: writes and handoff always ask', () => {
    const registrations = toManifestRegistrations(intelligenceAgentCapabilities, 'market-intelligence')
    const byToolName = new Map(registrations.map((registration) => [registration.toolName, registration]))

    for (const id of WRITE_CAPABILITY_IDS) {
      const registration = byToolName.get(id)
      expect(registration, id).toBeDefined()
      expect(registration!.readOnly).toBe(false)
      expect(registration!.requiresApproval).toBe('always')
      expect(registration!.timeoutMs).toBeGreaterThanOrEqual(10_000)
    }

    // handoff 也要问：它是动作邀请（请读者去填凭据），不是只读数据。
    const handoff = byToolName.get(HANDOFF_CAPABILITY_ID)
    expect(handoff).toBeDefined()
    expect(handoff!.readOnly).toBe(false)
    expect(handoff!.requiresApproval).toBe('always')
  })
})

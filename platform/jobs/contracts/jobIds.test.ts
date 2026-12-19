import { describe, expect, it } from 'vitest'

import { jobDefinitionIdOf } from './jobIds'

describe('jobDefinitionIdOf', () => {
  it('拼出 namespace.suffix，保留迁移期 id 字符串', () => {
    expect(jobDefinitionIdOf('market-intelligence', 'collectSource')).toBe('market-intelligence.collectSource')
    expect(jobDefinitionIdOf('platform', 'agent-task')).toBe('platform.agent-task')
  })

  it('拒绝空/非法 namespace 或 suffix', () => {
    expect(() => jobDefinitionIdOf('', 'x')).toThrow(/namespace-invalid/u)
    expect(() => jobDefinitionIdOf('Bad Name', 'x')).toThrow(/namespace-invalid/u)
    expect(() => jobDefinitionIdOf('ns', '')).toThrow(/suffix-invalid/u)
    expect(() => jobDefinitionIdOf('ns', 'a.b')).toThrow(/suffix-invalid/u)
  })
})

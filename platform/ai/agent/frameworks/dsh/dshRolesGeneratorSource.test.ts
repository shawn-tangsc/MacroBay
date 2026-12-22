import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * C4-2 守卫：DSH 角色生成器必须从能力注册表读角色，不再读产品角色表/派生视图。
 */
describe('generate-dsh-roles source', () => {
  const source = readFileSync(join(process.cwd(), 'scripts', 'generate-dsh-roles.mts'), 'utf8')

  it('reads capabilityRegistry and never imports the product role table/catalog', () => {
    expect(source).toContain('capabilities/generated/capabilityRegistry')
    expect(source).not.toContain('agentRoleCatalog')
    expect(source).not.toContain('contracts/agentRoles')
    expect(source).not.toContain('contracts/agentAvatarAssets')
    expect(source).not.toMatch(/from\s+['"][^'"]*products\//u)
  })
})

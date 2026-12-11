import { describe, expect, it } from 'vitest'

import { ZODIAC_PERSONAS } from '../agents/agents/zodiacPersonas'
import { agentRoles } from './agentRoles'

/**
 * 结构化身份（2026-12-11 用户问「戌狗几岁」查不到）：
 * 12 只的年龄/身高/管什么必须从 persona 散文里提成字段，且**两处不许漂**——
 * persona 里写的数必须等于结构化字段；name/模块名与 title 同源。
 */
describe('12 只生肖的结构化身份字段', () => {
  it('每只都有 beastAge / formAge / heightCm / moduleName，且与 persona 逐只相等', () => {
    const zodiac = agentRoles.filter((role) => role.agentId.startsWith('zodiac-'))
    expect(zodiac).toHaveLength(12)
    for (const role of zodiac) {
      const persona = ZODIAC_PERSONAS.find((entry) => entry.agentId === role.agentId)
      expect(persona, `${role.agentId} 缺 persona`).toBeDefined()
      expect(role.beastAge, `${role.agentId} beastAge`).toBe(persona!.beastAge)
      expect(role.formAge, `${role.agentId} formAge`).toBe(persona!.lookAge)
      expect(role.heightCm, `${role.agentId} heightCm`).toBe(persona!.height)
      const titleTail = role.title.split(' · ')[1]
      expect(role.moduleName, `${role.agentId} moduleName 与 title 第二段不一致`).toBe(titleTail)
    }
  })

  it('未启用只标在午马与亥猪；其余不填（视为启用）', () => {
    const disabled = agentRoles.filter((role) => role.enabled === false).map((role) => role.agentId)
    expect(disabled.sort()).toEqual(['zodiac-horse', 'zodiac-pig'])
  })
})

import { describe, expect, it } from 'vitest'

import { ZODIAC_PERSONAS } from '@products/market-intelligence/catalogs/zodiacPersonas'
import { agentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'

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

  it('12 只身份色键是最终表：戌狗是 teal（不是 gray），辰龙 periwinkle，酉鸡 lime', () => {
    const colors = Object.fromEntries(agentRoles.filter((role) => role.agentId.startsWith('zodiac-')).map((role) => [role.agentId, role.color]))
    expect(colors).toEqual({
      'zodiac-rat': 'sky', 'zodiac-ox': 'orange', 'zodiac-tiger': 'red', 'zodiac-rabbit': 'rose',
      'zodiac-dragon': 'periwinkle', 'zodiac-snake': 'green', 'zodiac-horse': 'brown', 'zodiac-goat': 'yellow',
      'zodiac-monkey': 'violet', 'zodiac-rooster': 'lime', 'zodiac-dog': 'teal', 'zodiac-pig': 'magenta'
    })
    expect(Object.values(colors)).not.toContain('gray')
  })

  it('未启用只标在午马与亥猪；其余不填（视为启用）', () => {
    const disabled = agentRoles.filter((role) => role.enabled === false).map((role) => role.agentId)
    expect(disabled.sort()).toEqual(['zodiac-horse', 'zodiac-pig'])
  })
})

import { describe, expect, it } from 'vitest'

import { agentRoles } from '../../contracts/agentRoles'
import { ZODIAC_PERSONAS, zodiacPersonaEntry, type ZodiacPersonaEntry } from './zodiacPersonas'

/**
 * 人设模板守卫（G1–G7，Chief 2026-12-10 定稿）。
 *
 * 为什么要有它：人设这一层每轮都在上下文里，而它只该写「怎么说」。写进「先…再…最后」，
 * 段序就有了第二份出处（第一份是各角色 SKILL.md），改一处另一处不会报错；写进阈值与时间窗口，
 * 就是让一句语气话夹带了判断。判据必须在**模板**上，不能靠人读。
 */
const CHINESE_LIMIT = 130
const ENGLISH_WORD_LIMIT = 90

type Violation = 'skeleton' | 'forbidden-word' | 'structure' | 'numeric-detail' | 'too-long'

/** ④ 口径类词：persona 不是写规矩的地方，出现即说明正文跑偏了。 */
const FORBIDDEN_WORDS: readonly string[] = ['SKILL', 'skill', '口径', '模块', '触发', '协议']

/** ② 段序连接与段数词：结构归 SKILL.md，人设里出现即红。 */
const STRUCTURE_PATTERNS: readonly RegExp[] = [
  /(先|再|最后|然后|接着|首先|逐项)/u,
  /[一两二三四五六七八九十\d]+\s*(段|块|小标题|部分)/u
]

/** ③ 阈值/价格/百分比/时间窗口：那是判断，不是语气。 */
const NUMERIC_PATTERNS: readonly RegExp[] = [
  /阈值|价格|百分比|百分点|时间窗口|[%％]/u,
  /\d+\s*(分钟|小时|天|周|月|年)/u
]

/** ⑤ 小弟名不进人设（也不进能力项与工具名——那会触发全部角色重置）。 */
const DEPUTY_NAMES: readonly string[] = ['青鳞', '墨鳞', '金鳞']

function violationsOf(entry: ZodiacPersonaEntry, role: { title: string; en: string }): Violation[] {
  const found: Violation[] = []
  const zh = entry.zh
  const en = entry.en

  // G2：骨架可解析——「你是{干支+模块}，{年龄} 岁，{性别}。」开头，「忌：」在；英文同一骨架。
  const zhHead = `你是${role.title}，${entry.age} 岁，${entry.gender}。`
  const enHead = `You are "MacroBay · ${role.en}", ${entry.age}, ${entry.gender === '女' ? 'she' : 'he'}.`
  if (!zh.startsWith(zhHead) || !zh.includes('忌：')) found.push('skeleton')
  if (!en.startsWith(enHead) || !en.includes('Never:')) found.push('skeleton')

  // ③④⑤ 对中英两份都扫。
  for (const text of [zh, en]) {
    if (FORBIDDEN_WORDS.some((word) => text.includes(word))) found.push('forbidden-word')
    if (STRUCTURE_PATTERNS.some((pattern) => pattern.test(text))) found.push('structure')
    if (NUMERIC_PATTERNS.some((pattern) => pattern.test(text))) found.push('numeric-detail')
    if (DEPUTY_NAMES.some((name) => text.includes(name))) found.push('forbidden-word')
  }

  // G6：长度上限——中文按字、英文按词。
  if ([...zh].length > CHINESE_LIMIT) found.push('too-long')
  if (en.split(/\s+/u).filter((word) => word.length > 0).length > ENGLISH_WORD_LIMIT) found.push('too-long')

  return found
}

describe('十二生肖人设模板 G1–G7', () => {
  it('G1 恰好 12 段，键与角色表一一对应（顺序也一致）', () => {
    expect(ZODIAC_PERSONAS).toHaveLength(12)
    expect(ZODIAC_PERSONAS.map((entry) => entry.agentId)).toEqual(agentRoles.map((role) => role.agentId))
  })

  it('G2–G6 每段骨架可解析、没有口径词与段序、没有阈值、长度不超上限', () => {
    for (const role of agentRoles) {
      const entry = zodiacPersonaEntry(role.agentId)
      expect(entry, `${role.agentId} 缺少人设`).toBeDefined()
      expect(violationsOf(entry!, role), `${role.agentId} 违反 ${violationsOf(entry!, role).join(',')}`).toEqual([])
    }
  })

  it('G6 反向：删掉「忌：」→ 骨架判红', () => {
    const role = agentRoles[0]!
    const entry = zodiacPersonaEntry(role.agentId)!
    const broken = { ...entry, zh: entry.zh.replace('忌：', '') }
    expect(violationsOf(broken, role)).toContain('skeleton')
  })

  it('G7 反向：塞一个 SKILL → 口径词判红；塞一句段序 → 段序判红', () => {
    const role = agentRoles[0]!
    const entry = zodiacPersonaEntry(role.agentId)!
    expect(violationsOf({ ...entry, zh: `${entry.zh}SKILL` }, role)).toContain('forbidden-word')
    expect(violationsOf({ ...entry, zh: `${entry.zh}先写这个，再写那个。` }, role)).toContain('structure')
  })

  it('G7 小弟名在 14 段人设文本里 0 处', () => {
    for (const entry of ZODIAC_PERSONAS) {
      for (const name of DEPUTY_NAMES) {
        expect(entry.zh.includes(name)).toBe(false)
        expect(entry.en.includes(name)).toBe(false)
      }
    }
  })
})

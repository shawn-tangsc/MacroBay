import { describe, expect, it } from 'vitest'

import { agentRoles } from '../../contracts/agentRoles'
import { ZODIAC_PERSONAS, zodiacPersonaEntry, type ZodiacPersonaEntry } from './zodiacPersonas'

/**
 * 人设模板守卫（G1–G7，Chief 2026-12-10 定稿；2026-12-11 按用户正式设定改骨架）。
 *
 * 为什么要有它：人设这一层每轮都在上下文里，而它只该写「怎么说」。写进「先…再…最后」，段序就有
 * 第二份出处（第一份是各角色 SKILL.md），改一处另一处不会报错；写进阈值，就是让一句语气话夹带了判据。
 *
 * 骨架：`你是{干支}，{身高}，{性别}，{观内身份}。{擅长}。{语气}。忌：{三条}。`
 * —— 用户 2026-12-10 的设定表里，身高与性别就是角色设定的一部分（Chief 2026-12-11 定：身高进 persona，
 * 气质形状圆/方不进文案，那是给界面做头像与站位的）。
 */
const CHINESE_LIMIT = 180
const ENGLISH_WORD_LIMIT = 90

/** 用户设定表（2026-12-10）的独立副本：人设里的身高/性别必须与它逐条相等，漂了就红。 */
const PROFILE: Readonly<Record<string, { height: number; gender: '女' | '男'; age: number }>> = Object.freeze({
  'zodiac-rat': { height: 118, gender: '女', age: 34 },
  'zodiac-ox': { height: 188, gender: '男', age: 41 },
  'zodiac-tiger': { height: 190, gender: '女', age: 29 },
  'zodiac-rabbit': { height: 132, gender: '女', age: 27 },
  'zodiac-dragon': { height: 205, gender: '男', age: 45 },
  'zodiac-snake': { height: 172, gender: '女', age: 33 },
  'zodiac-horse': { height: 195, gender: '男', age: 38 },
  'zodiac-goat': { height: 160, gender: '女', age: 36 },
  'zodiac-monkey': { height: 128, gender: '男', age: 31 },
  'zodiac-rooster': { height: 145, gender: '男', age: 30 },
  'zodiac-dog': { height: 178, gender: '男', age: 40 },
  'zodiac-pig': { height: 150, gender: '男', age: 35 }
})

type Violation = 'skeleton' | 'profile' | 'forbidden-word' | 'structure' | 'numeric-detail' | 'too-long'

/** ④ 口径类词：persona 不是写规矩的地方，出现即说明正文跑偏了。 */
const FORBIDDEN_WORDS: readonly string[] = ['SKILL', 'skill', '口径', '模块', '触发', '协议']

/**
 * ② 段序连接与段数词：结构归 SKILL.md。
 *
 * 只挡「先…再…」这种成对的先后，不挡单个「再」——定稿里「按平台格式审过再发」是时间副词，
 * 不是段序；把单字「再」也算进来，红的会是正常中文而不是结构。
 */
const STRUCTURE_PATTERNS: readonly RegExp[] = [
  /先[^。！？]{0,12}再/u,
  /最后|然后|接着|首先|逐项|逐条/u,
  /[一两二三四五六七八九十\d]+\s*(段|块|小标题|部分)/u
]

/**
 * ③ 阈值/百分比/时间窗口：那是判断，不是语气。
 *
 * 定稿里「发布前 24 小时到 10 分钟」「08:00、16:00、24:00」写的是这只角色**干什么活**，
 * 不是判据阈值——所以这里只挡判断词（阈值/百分比/百分点/时间窗口），数字本身不挡。
 */
const NUMERIC_PATTERNS: readonly RegExp[] = [/阈值|百分比|百分点|时间窗口|[%％]/u]

/** ⑤ 小弟名不进人设（也不进能力项与工具名——那会触发全部角色重置）。 */
const DEPUTY_NAMES: readonly string[] = ['青鳞', '墨鳞', '金鳞']

function violationsOf(entry: ZodiacPersonaEntry, role: { title: string; en: string }): Violation[] {
  const found: Violation[] = []
  const { zh, en } = entry

  // G2：骨架可解析——「你是{干支}，{身高}，{性别}，」开头，「忌：」在；英文同一骨架。
  const zhHead = `你是${entry.zodiac}，${entry.height}，${entry.gender}，${entry.age} 岁，`
  const enHead = `You are "MacroBay · ${role.en}", ${entry.height}, ${entry.gender === '女' ? 'she' : 'he'}, ${entry.age},`
  if (!role.title.startsWith(`${entry.zodiac} · `)) found.push('skeleton')
  if (!zh.startsWith(zhHead) || !zh.includes('忌：')) found.push('skeleton')
  if (!en.startsWith(enHead) || !en.includes('Never:')) found.push('skeleton')

  // G7：身高与性别必须与用户设定表一致（不只「看起来有数字」）。
  const profile = PROFILE[entry.agentId]
  if (profile === undefined || profile.height !== entry.height || profile.gender !== entry.gender || profile.age !== entry.age) {
    found.push('profile')
  }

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
    expect(Object.keys(PROFILE)).toHaveLength(12)
  })

  it('G2–G6 每段骨架可解析、身高性别年龄三项对得上、没有口径词与段序、没有阈值、长度不超上限', () => {
    for (const role of agentRoles) {
      const entry = zodiacPersonaEntry(role.agentId)
      expect(entry, `${role.agentId} 缺少人设`).toBeDefined()
      expect(violationsOf(entry!, role), `${role.agentId} 违反 ${violationsOf(entry!, role).join(',')}`).toEqual([])
    }
  })

  it('G2 反向：删掉「忌：」→ 骨架判红', () => {
    const role = agentRoles[0]!
    const entry = zodiacPersonaEntry(role.agentId)!
    expect(violationsOf({ ...entry, zh: entry.zh.replace('忌：', '') }, role)).toContain('skeleton')
  })

  it('G7 反向：身高/年龄与设定表不符 → profile 判红；塞 SKILL / 段序 → 各自判红', () => {
    const role = agentRoles[0]!
    const entry = zodiacPersonaEntry(role.agentId)!
    expect(violationsOf({ ...entry, height: entry.height + 1 }, role)).toContain('profile')
    expect(violationsOf({ ...entry, zh: `${entry.zh}SKILL` }, role)).toContain('forbidden-word')
    expect(violationsOf({ ...entry, zh: `${entry.zh}先写这个，再写那个。` }, role)).toContain('structure')
  })

  it('G7 小弟名在 12 段人设文本里 0 处', () => {
    for (const entry of ZODIAC_PERSONAS) {
      for (const name of DEPUTY_NAMES) {
        expect(entry.zh.includes(name)).toBe(false)
        expect(entry.en.includes(name)).toBe(false)
      }
    }
  })
})

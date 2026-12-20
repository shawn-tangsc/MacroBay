import { describe, expect, it } from 'vitest'

import { agentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { TONE_SCOPE_RULE, ZODIAC_PERSONAS, zodiacPersonaEntry, type ZodiacPersonaEntry } from '@products/market-intelligence/catalogs/zodiacPersonas'

/**
 * 人设模板守卫（用户 2026-12-10 正式设定；Chief 2026-12-11 定稿）。
 *
 * 骨架：`你是{干支}，化形{神兽年龄}，看着像 {化形年龄} 岁，{性别}，{身高} 高。`
 *       `你在软件里管「{模块}」：…` + 背景/最强/性格/语气/忌。
 *
 * 三条口径（Chief 定）：
 *  - 语气只在日常对话生效，分析产出按各自 skill——那句固定文案在 instructions 里（`TONE_SCOPE_RULE`）；
 *  - 粗话只许出现在寅虎、亥猪两段，且只在对话、只用语气词级，任何产出里一句都不许有；
 *  - 「怎么写」不进 persona（那是 skill 的事）。
 */
const CHINESE_LIMIT = 220
const ENGLISH_WORD_LIMIT = 130

/** 独立 Profile 副本：身高/性别/化形年龄/神兽年龄必须与用户设定表逐条相等，漂了就红。 */
const PROFILE: Readonly<Record<string, { height: number; gender: '女' | '男'; lookAge: number; beastAge: number }>> =
  Object.freeze({
    'zodiac-rat': { height: 118, gender: '女', lookAge: 34, beastAge: 720 },
    'zodiac-ox': { height: 188, gender: '男', lookAge: 41, beastAge: 1650 },
    'zodiac-tiger': { height: 190, gender: '女', lookAge: 29, beastAge: 980 },
    'zodiac-rabbit': { height: 132, gender: '女', lookAge: 27, beastAge: 410 },
    'zodiac-dragon': { height: 205, gender: '男', lookAge: 45, beastAge: 3600 },
    'zodiac-snake': { height: 172, gender: '女', lookAge: 33, beastAge: 1300 },
    'zodiac-horse': { height: 195, gender: '男', lookAge: 38, beastAge: 2100 },
    'zodiac-goat': { height: 160, gender: '女', lookAge: 36, beastAge: 760 },
    'zodiac-monkey': { height: 128, gender: '男', lookAge: 31, beastAge: 540 },
    'zodiac-rooster': { height: 145, gender: '男', lookAge: 30, beastAge: 330 },
    'zodiac-dog': { height: 178, gender: '男', lookAge: 40, beastAge: 1450 },
    'zodiac-pig': { height: 150, gender: '男', lookAge: 35, beastAge: 620 }
  })

type Violation =
  | 'skeleton' | 'profile' | 'module' | 'tone-scope' | 'forbidden-word' | 'structure' | 'numeric-detail'
  | 'coarse' | 'too-long'

/** ④ 口径类词：persona 不是写规矩的地方。 */
const FORBIDDEN_WORDS: readonly string[] = ['SKILL', 'skill', '模块', '触发', '协议']

/**
 * ② 编号与先后连接。
 *
 * 只挡三段以上的流程串（先…再…最后）与中文序号（一、二、）——「先给结论再说理由」是说话方式，
 * 不是结构；把两个词也算进来，红的会是正常中文而不是结构。
 */
const STRUCTURE_PATTERNS: readonly RegExp[] = [
  /先[^。！？]{0,12}再[^。！？]{0,12}最后/u,
  /[一二三四五六七八九十]、/u,
  /逐项/u,
  /[一两二三四五六七八九十\d]+\s*(段|块|小标题|部分)/u
]

/** ③ 阈值/百分比：那是判断，不是语气。 */
const NUMERIC_PATTERNS: readonly RegExp[] = [/阈值|百分比|百分点|时间窗口|[%％]/u]

/** ⑤ 小弟名不进人设。 */
const DEPUTY_NAMES: readonly string[] = ['青鳞', '墨鳞', '金鳞']

/** ⑥ 粗话只许这两只，且必须带「语气词一级」的约束。 */
const COARSE_WORDS: readonly string[] = ['废话', '扯淡', '别逗了', '怕个屁', '屁话']
const COARSE_ALLOWED = new Set(['zodiac-tiger', 'zodiac-pig'])

function violationsOf(entry: ZodiacPersonaEntry, role: { title: string; en: string }): Violation[] {
  const found: Violation[] = []
  const { zh, en } = entry
  const module = role.title.includes(' · ') ? role.title.split(' · ')[1]! : ''

  // G2：骨架可解析——神兽年龄、化形年龄、性别、身高四项都在；「忌：」在。
  if (!role.title.startsWith(`${entry.zodiac} · `)) found.push('skeleton')
  if (!zh.startsWith(`你是${entry.zodiac}，化形`) || !zh.includes('化形')) found.push('skeleton')
  if (!zh.includes(`（${entry.beastAge} 岁）`)) found.push('skeleton')
  if (!zh.includes(`看着像 ${entry.lookAge} 岁，${entry.gender}，${entry.height} 高`)) found.push('skeleton')
  if (!zh.includes('忌：') || !en.includes('Never:')) found.push('skeleton')

  // G3：每段都要能指出软件里哪个模块，模块名与角色表一致。
  if (module === '' || !zh.includes(`你在软件里管「${module}」：`) || !en.toLowerCase().includes('in the app you run')) {
    found.push('module')
  }

  // G4：身高/性别/化形年龄/神兽年龄与设定表一致。
  const profile = PROFILE[entry.agentId]
  if (
    profile === undefined
    || profile.height !== entry.height
    || profile.gender !== entry.gender
    || profile.lookAge !== entry.lookAge
    || profile.beastAge !== entry.beastAge
  ) {
    found.push('profile')
  }

  // G5：粗话只许寅虎、亥猪；且这两段必须带「语气词一级」的约束。
  const hasCoarse = COARSE_WORDS.some((word) => zh.includes(word) || en.includes(word))
  if (hasCoarse && !COARSE_ALLOWED.has(entry.agentId)) found.push('coarse')

  // G6：口径词、编号与段序、阈值、小弟名。
  for (const text of [zh, en]) {
    if (FORBIDDEN_WORDS.some((word) => text.includes(word))) found.push('forbidden-word')
    if (STRUCTURE_PATTERNS.some((pattern) => pattern.test(text))) found.push('structure')
    if (NUMERIC_PATTERNS.some((pattern) => pattern.test(text))) found.push('numeric-detail')
    if (DEPUTY_NAMES.some((name) => text.includes(name))) found.push('forbidden-word')
  }

  // G7：长度上限——中文按字、英文按词。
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

  it('G2–G7 每段骨架可解析、四项设定对得上、模块指得出来、没有越界内容、长度不超上限', () => {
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

  it('G4/G3 反向：化形年龄改一号 → profile 红；模块名换掉 → module 红', () => {
    const role = agentRoles[0]!
    const entry = zodiacPersonaEntry(role.agentId)!
    expect(violationsOf({ ...entry, lookAge: entry.lookAge + 1 }, role)).toContain('profile')
    expect(violationsOf({ ...entry, zh: entry.zh.replace('「行情观察台」', '「别的模块」') }, role)).toContain('module')
  })

  it('G5/G6 反向：往卯兔塞粗话 → coarse 红；塞 SKILL / 三段流程 → 各自红', () => {
    const entry = zodiacPersonaEntry('zodiac-rabbit')!
    const role = agentRoles.find((candidate) => candidate.agentId === 'zodiac-rabbit')!
    expect(violationsOf({ ...entry, zh: `${entry.zh}废话。` }, role)).toContain('coarse')
    expect(violationsOf({ ...entry, zh: `${entry.zh}SKILL` }, role)).toContain('forbidden-word')
    expect(violationsOf({ ...entry, zh: `${entry.zh}先写这个，再写那个，最后收尾。` }, role)).toContain('structure')
  })

  it('G5 博主口气只在写文章时用，其余时候按 skill（2026-12-15 用户收窄）', () => {
    // 断在「什么时候用」这条判据上：只断「粗话」会被任何一句带着粗话的文案满足（假绿）。
    expect(TONE_SCOPE_RULE).toContain('写手写文章时')
    expect(TONE_SCOPE_RULE).toContain('口头禅')
    expect(TONE_SCOPE_RULE).toContain('不改结构、数字与判据')
    expect(TONE_SCOPE_RULE).toContain('其余时候')
    expect(TONE_SCOPE_RULE).toContain('粗话不入')
    expect(TONE_SCOPE_RULE).toContain('干净利落')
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

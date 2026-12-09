import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  BYPASS_DATA_GUARD,
  BYPASS_PRESETS,
  PRESET_BLOCK_BEGIN,
  PRESET_BLOCK_END,
  buildPresetBlock,
  chiefPersona,
  ensureAgentPresets
} from './bypassEmbedPresets'

/**
 * 预置智能体的四条判据（用户 2026-12-04：把观潮的角色内置进旁路，且像 DS Bot 那样有个默认 Chief）。
 *  - 五条声明形状正确、id 合法、order 递增、人设**逐字**等于仓里那份 instructions；
 *  - 幂等：第二次零写入；块在就不再动（用户在块里改过也不覆盖）；
 *  - 不覆盖默认：`agent-preset-registry` 已存在就不写；
 *  - 失败不静默：写不进去返回具名原因。
 */
const roots: string[] = []
const tempHome = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'mb-preset-'))
  roots.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const repoAgents = join(process.cwd(), 'products', 'market-intelligence', 'agents', 'agents')
// 夹具：平台用例只验「传进来的共用写法被逐字带进人设」，不 import 产品代码
// （那条「产品的共用写法真的进了预置」属产品侧事实，用例搬到产品侧）。
const SHARED = '一、先给结论再给依据。\n二、拿不到数据写拿不到，不许编。\n三、不写仓位与止损。'

describe('预置声明的形状', () => {
  it('花名册恰好四条：chief（就是市场解读）+ 宏观 + 舆情 + 日报，且没有与 chief 重复的那条', () => {
    // 手写四条（用户要求保留）＋ 十二生肖（构建期从产品那张表渲染）；数量跟着表走，不写死。
    expect(BYPASS_PRESETS.filter((preset) => !preset.id.startsWith('zodiac-'))).toHaveLength(4)
    expect(BYPASS_PRESETS.filter((preset) => preset.id.startsWith('zodiac-'))).toHaveLength(12)
    expect(BYPASS_PRESETS).toHaveLength(16)
    for (const preset of BYPASS_PRESETS) expect(preset.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    // 前四条是手写的（顺序固定）；其后是十二生肖，按表里的 order 升序。
    expect(BYPASS_PRESETS.slice(0, 4).map((preset) => preset.id)).toEqual([
      'chief',
      'macro-event-analyst',
      'news-sentiment-analyst',
      'daily-brief-editor'
    ])
    expect(BYPASS_PRESETS.slice(0, 4).map((preset) => preset.order)).toEqual([1, 2, 3, 4])
    const zodiacOrders = BYPASS_PRESETS.filter((preset) => preset.id.startsWith('zodiac-')).map((preset) => preset.order)
    expect(zodiacOrders).toEqual([...zodiacOrders].sort((left, right) => left - right))
    // 用户定：市场解读就是 chief 本人，不能再有第二条同身份
    expect(BYPASS_PRESETS.some((preset) => preset.id === 'crypto-market-analyst')).toBe(false)
    expect(BYPASS_PRESETS.find((preset) => preset.id === 'chief')?.name).toBe('市场解读')
  })

  it('chief 的 prefix = 护栏 + 主理人职责段 + 共用写法（每一条都逐条包含）', () => {
    const claim = BYPASS_PRESETS.find((preset) => preset.id === 'chief')
    const persona = chiefPersona({
      instructions: claim?.personaPrefix ?? '',
      sharedWritingBlock: SHARED
    })
    expect(persona.startsWith(BYPASS_DATA_GUARD)).toBe(true)
    // 2026-12-05 口径改成：chief 是团队主 agent（主理人），不再是「市场解读」本人。
    // 所以不再校验「逐字来自产品那份 instructions」，改为校验职责字样确实在。
    for (const keyword of ['主 agent', '拆开', 'delegate_work', '汇总成一份', '默认入口', '缺口三态']) {
      expect(persona).toContain(keyword)
    }
    // 共用写法：**整段逐字**必须在（不是只查关键词）——那份文本只有一个来源，
    // 漂移风险就在这段；只查关键词等于把守卫拆了。再逐行补一遍，定位更直接。
    expect(persona).toContain(SHARED)
    for (const line of SHARED.split('\n').map((entry) => entry.trim()).filter((entry) => entry.length > 0)) {
      expect(persona).toContain(line)
    }
    expect(claim?.skillDir).toBe('market-analysis')
  })

  it('三个角色的 persona 逐字等于仓里对应 file 的中文 instructions（抄，不许改写）', () => {
    const pairs: Array<[string, string]> = [
      ['macroEventAnalyst.ts', 'macro-event-analyst'],
      ['newsSentimentAnalyst.ts', 'news-sentiment-analyst'],
      ['dailyBriefEditor.ts', 'daily-brief-editor']
    ]
    for (const [file, presetId] of pairs) {
      const source = readFileSync(join(repoAgents, file), 'utf8')
      const preset = BYPASS_PRESETS.find((entry) => entry.id === presetId)
      expect(preset?.personaPrefix, `${file} 的 instructions 必须逐字出现在 preset 里`).toBeTruthy()
      expect(source).toContain(preset?.personaPrefix ?? '')
    }
  })

  it('技能指向真实存在的 SKILL.md 目录（每一本都要查，不是只看第一本）', () => {
    const skillsRoot = join(process.cwd(), 'products', 'market-intelligence', 'agents', 'skills')
    for (const preset of BYPASS_PRESETS) {
      const dirs = preset.skillDirs ?? (preset.skillDir === undefined ? [] : [preset.skillDir])
      for (const dirName of dirs) {
        const dir = join(skillsRoot, dirName)
        expect(readFileSync(join(dir, 'SKILL.md'), 'utf8').length, `${preset.id} 的 ${dirName}`).toBeGreaterThan(0)
      }
    }
  })

  it('生成的块：五条 insert、每条都有 persona、技能行只在给了 skillsRoot 时出现', () => {
    const withSkills = buildPresetBlock({ skillsRoot: '/x/skills', sharedWritingBlock: SHARED })
    expect(withSkills).toContain(PRESET_BLOCK_BEGIN)
    expect(withSkills).toContain(PRESET_BLOCK_END)
    // 角色预置 N 条 + 1 条频道只读 preset
    expect((withSkills.match(/name: '@deepseek-ai\/dsh-agent-preset'/g) ?? []).length).toBe(BYPASS_PRESETS.length + 1)
    // persona 只挂在角色上；频道那条**故意不挂**（挂了 ds-bot 判 fits=false）
    expect((withSkills.match(/name: '@deepseek-ai\/dsh-persona'/g) ?? []).length).toBe(BYPASS_PRESETS.length)
    // 技能只挂角色
    expect((withSkills.match(/dsh-skill-filesystem/g) ?? []).length).toBe(BYPASS_PRESETS.length)
    expect(buildPresetBlock({ sharedWritingBlock: SHARED })).not.toContain('dsh-skill-filesystem')
  })
})

describe('写进 profile 覆盖层', () => {
  const profileFile = (home: string): string => join(home, 'profiles', 'web', 'cordis.patch.yml')

  it('首次写入：五条预置 + 默认 chief，原文件里的别的条目原样保留', () => {
    const home = tempHome()
    mkdirSync(join(home, 'profiles', 'web'), { recursive: true })
    writeFileSync(profileFile(home), '- id: workspace-controller\n  config:\n    documentsDirectory: "/x/ws"\n', 'utf8')
    expect(ensureAgentPresets({ dshHome: home, sharedWritingBlock: SHARED })).toBe('written')
    const text = readFileSync(profileFile(home), 'utf8')
    expect(text).toContain('workspace-controller')
    expect(text).toContain(PRESET_BLOCK_BEGIN)
    expect(text).toContain('- id: agent-preset-registry')
    expect(text).toContain('default: chief')
  })

  it('幂等：第二次零写入（文件字节不变）', () => {
    const home = tempHome()
    expect(ensureAgentPresets({ dshHome: home, sharedWritingBlock: SHARED })).toBe('written')
    const before = readFileSync(profileFile(home), 'utf8')
    expect(ensureAgentPresets({ dshHome: home, sharedWritingBlock: SHARED })).toBe('already')
    expect(readFileSync(profileFile(home), 'utf8')).toBe(before)
  })

  it('块内容变了 → 原地换块（不是「有就跳过」），块外条目原样保留', () => {
    const home = tempHome()
    mkdirSync(join(home, 'profiles', 'web'), { recursive: true })
    writeFileSync(profileFile(home), '- id: workspace-controller\n  config:\n    documentsDirectory: "/x/ws"\n', 'utf8')
    expect(ensureAgentPresets({ dshHome: home, sharedWritingBlock: SHARED })).toBe('written')
    // 换一份「共用写法」——等价于产品改了角色人设。
    const changed = `${SHARED}\n（新增一条）`
    expect(ensureAgentPresets({ dshHome: home, sharedWritingBlock: changed })).toBe('rewritten')
    const text = readFileSync(profileFile(home), 'utf8')
    expect(text).toContain('（新增一条）')
    expect(text).toContain('workspace-controller')
    expect((text.match(/agent-preset-registry/g) ?? []).length).toBe(1)
    // 再跑一次同样的内容 → 幂等。
    expect(ensureAgentPresets({ dshHome: home, sharedWritingBlock: changed })).toBe('already')
  })

  it('不覆盖用户改过的默认：已有 agent-preset-registry 行 → 不写默认', () => {
    const home = tempHome()
    mkdirSync(join(home, 'profiles', 'web'), { recursive: true })
    writeFileSync(profileFile(home), '- id: agent-preset-registry\n  config:\n    default: minimal\n', 'utf8')
    expect(ensureAgentPresets({ dshHome: home, sharedWritingBlock: SHARED })).toBe('written')
    const text = readFileSync(profileFile(home), 'utf8')
    expect((text.match(/default: chief/g) ?? []).length).toBe(0)
    expect(text).toContain('default: minimal')
  })

  it('技能目录不存在 → 不挂技能行，但预置照样写', () => {
    const home = tempHome()
    expect(ensureAgentPresets({ dshHome: home, sharedWritingBlock: SHARED, skillsRoot: '/nonexistent/skills' })).toBe('written')
    const text = readFileSync(profileFile(home), 'utf8')
    expect(text).toContain(PRESET_BLOCK_BEGIN)
    expect(text).not.toContain('dsh-skill-filesystem')
  })

  it('写不进去 → 具名失败（父路径被占成文件）', () => {
    const home = tempHome()
    writeFileSync(join(home, 'profiles'), 'not a dir', 'utf8')
    const result = ensureAgentPresets({ dshHome: home, sharedWritingBlock: SHARED })
    expect(result.startsWith('failed:')).toBe(true)
  })
})

describe('频道用的只读 preset（架构师安全红线）', () => {
  it('生成块里有 channel-restricted，且不挂 persona / bash / terminal / 写盘', () => {
    const block = buildPresetBlock({ sharedWritingBlock: 'SHARED', skillsRoot: undefined })
    const index = block.indexOf('id: preset-channel-restricted')
    expect(index).toBeGreaterThan(0)
    const section = block.slice(index, index + 900)
    expect(section).toContain("id: channel-restricted")
    expect(section).toContain("name: '@deepseek-ai/dsh-tool-fs'")
    expect(section).toContain('write: false')
    expect(section).toContain('edit: false')
    // 关键三条：不写人设（否则 ds-bot 判 fits=false）、不挂执行、不挂终端
    expect(section).not.toContain('dsh-persona')
    expect(section).not.toContain('dsh-tool-bash')
    expect(section).not.toContain('dsh-terminal')
  })
})

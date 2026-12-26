import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  DSH_DATA_GUARD,
  DSH_PRESETS,
  PRESET_BLOCK_BEGIN,
  PRESET_BLOCK_END,
  buildPresetBlock,
  chiefPersona,
  ensureAgentPresets
} from './dshPresets.ts'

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

// 产品技能目录（2026-12-20 实核）：历史：C8 之前技能在 `agents/skills`，现已搬到产品顶层 `skills/`；
// 与生成物 `products/generated/productSkillsRoots.ts` 的 `PRODUCT_SKILLS_DEV_DIRS` 同一路径。
const repoSkills = join(process.cwd(), 'products', 'crypto', 'skills')
const sharedSkillsRoot = join(process.cwd(), 'capabilities', 'shared-skills')
/** 平台公共技能根（chief 的 `market-analysis` 等已迁到 `platform/ai/agent/skills`）。 */
const platformSkillsRoot = join(process.cwd(), 'platform', 'ai', 'agent', 'skills')
// 能力包技能根（架构师 2026-12-18）：`publish-*`、日历、`funds`、`positioning`、`news-sentiment-analysis`
// 都已搬进各自能力包；产品根不再有这些目录。
const capabilitySkillsRoots = readdirSync(join(process.cwd(), 'capabilities'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(process.cwd(), 'capabilities', entry.name, 'skills')))
  .map((entry) => join(process.cwd(), 'capabilities', entry.name, 'skills'))

/** 技能目录：先产品根、再各能力包/共享/平台根；都找不到时给产品根（读不到就红，不静默跳过）。 */
function skillDirPath(dir: string): string {
  return [join(repoSkills, dir), ...capabilitySkillsRoots.map((root) => join(root, dir)), join(sharedSkillsRoot, dir), join(platformSkillsRoot, dir)]
    .find((candidate) => existsSync(join(candidate, 'SKILL.md')))
    ?? join(repoSkills, dir)
}
// 夹具：平台用例只验「传进来的共用写法被逐字带进人设」，不 import 产品代码
// （那条「产品的共用写法真的进了预置」属产品侧事实，用例搬到产品侧）。
const SHARED = '一、先给结论再给依据。\n二、拿不到数据写拿不到，不许编。\n三、不写仓位与止损。'

describe('预置声明的形状', () => {
  it('预置只剩 chief + 十二生肖（2026-12-10 三条内置角色退役）', () => {
    // 手写只剩 chief；十二生肖 + 巳蛇的四个写手来自角色表。**按集合断言，不按条数**——
    // 条数会随写手增减而变（2026-12-11：4 个写手进来时 12/13 这两条就红了），集合才是契约。
    expect(new Set(DSH_PRESETS.map((preset) => preset.id))).toEqual(new Set([
      'chief',
      'zodiac-rat', 'zodiac-ox', 'zodiac-tiger', 'zodiac-rabbit', 'zodiac-dragon', 'zodiac-snake',
      'zodiac-horse', 'zodiac-goat', 'zodiac-monkey', 'zodiac-rooster', 'zodiac-dog', 'zodiac-pig',
      'publish-writer-bailin', 'publish-writer-qinglin', 'publish-writer-molin', 'publish-writer-jinlin',
      'publish-writer-yinlin', 'publish-material-canglin',
      'ox-division-fetcher', 'ox-division-checker', 'zodiac-monkey-fetch', 'zodiac-monkey-digest',
      'zodiac-monkey-news-a', 'zodiac-monkey-news-b'
    ]))
    for (const retired of ['macro-event-analyst', 'news-sentiment-analyst', 'daily-brief-editor']) {
      expect(DSH_PRESETS.some((preset) => preset.id === retired)).toBe(false)
    }
    for (const preset of DSH_PRESETS) expect(preset.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    // 用户定：市场解读就是 chief 本人，不能再有第二条同身份
    expect(DSH_PRESETS.some((preset) => preset.id === 'crypto-market-analyst')).toBe(false)
    expect(DSH_PRESETS.find((preset) => preset.id === 'chief')?.name).toBe('市场解读')
  })

  it('分组名：生肖 = 自己的模块名；写手/小弟 = 主人的模块名（2026-12-11）', () => {
    // 小弟 id 也是 zodiac- 开头，这里必须按 groupKind 排除，否则「12 只」会数成 14。
    const zodiac = DSH_PRESETS.filter((preset) => preset.id.startsWith('zodiac-') && preset.groupKind !== 'deputy')
    expect(zodiac).toHaveLength(12)
    for (const preset of zodiac) {
      expect(preset.section, `${preset.id} 没有分组名`).toBe(preset.name)
    }
    // 四个写手落在主人「巳蛇 · 新闻编辑部」组里，不是各自成一个顶层组（用户 2026-12-11 截图）。
    const writers = DSH_PRESETS.filter((preset) => preset.id.startsWith('publish-writer-'))
    expect(writers.length).toBeGreaterThan(0)
    for (const preset of writers) {
      expect(preset.section, `${preset.id} 该归主人组`).toBe('巳蛇 · 新闻编辑部')
      // 写手与主人同组，**不带**「 · 小弟」后缀（那是 deputy 的组形态）。
      expect(preset.section, `${preset.id} 写手不该自成小弟组`).not.toContain(' · 小弟')
      // 反向：写手的分组等于自己的 title 即红（那就是「各自一个顶层组」的错形态）。
      expect(preset.section, `${preset.id} 分组写成了自己的 title`).not.toBe(preset.name)
    }
  })

  it('四只小弟：和主人**同一个组**（用户 2026-12-11 第三次强调），常驻', () => {
    const expected: Array<[string, string]> = [
      ['ox-division-fetcher', '丑牛 · 事件监听台'],
      ['ox-division-checker', '丑牛 · 事件监听台'],
      ['zodiac-monkey-fetch', '申猴 · 情报黑市'],
      ['zodiac-monkey-digest', '申猴 · 情报黑市']
    ]
    for (const [id, section] of expected) {
      const preset = DSH_PRESETS.find((candidate) => candidate.id === id)
      expect(preset, `${id} 没进预置`).toBeDefined()
      expect(preset!.section, `${id} 分组`).toBe(section)
      // 常驻：侧栏能看见（2026-12-11 改口，不再「现建现用」）。
      expect(preset!.seedOnStartup, `${id} 应常驻`).toBe(true)
      // 相等断言：小弟的组 = 主人那只的组（不是「以主人开头」）。
      const owner = DSH_PRESETS.find((candidate) => candidate.id === (id.startsWith('ox-') ? 'zodiac-ox' : 'zodiac-monkey'))
      expect(preset!.section).toBe(owner!.section)
    }
    // 生成物里不许出现任何「 · 小弟」结尾的组；组数 === 12 个模块组。
    expect(DSH_PRESETS.filter((preset) => (preset.section ?? '').endsWith(' · 小弟'))).toEqual([])
    const modules = new Set(DSH_PRESETS.filter((preset) => preset.seedOnStartup !== undefined || preset.id.startsWith('zodiac-'))
      .map((preset) => preset.section).filter((section): section is string => section !== undefined))
    expect(modules.size).toBe(12)
  })

  it('chief 的 prefix = 护栏 + 主理人职责段 + 共用写法（每一条都逐条包含）', () => {
    const claim = DSH_PRESETS.find((preset) => preset.id === 'chief')
    const persona = chiefPersona({
      instructions: claim?.personaPrefix ?? '',
      sharedWritingBlock: SHARED
    })
    expect(persona.startsWith(DSH_DATA_GUARD)).toBe(true)
    // 2026-12-10：人设与调度口径分两段落地（Chief 定稿）——人设只说是什么样的人，
    // 派活/汇总/默认入口这些办事规则留在调度段，别混进人设。
    expect(persona).toContain('你是小道童，化形三百年上下')
    for (const keyword of ['delegate_work', '汇总成一份', '默认入口', '缺口三态']) {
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

  it('三条退役角色：技能目录都还在，但预置里不再有它们', () => {
    // 用户说的是「角色不要了」，不是「技能删掉」——这两件事必须能同时被验到。
    for (const dir of ['macro-event-analysis', 'news-sentiment-analysis', 'daily-brief-editor']) {
      expect(readFileSync(join(skillDirPath(dir), 'SKILL.md'), 'utf8').length).toBeGreaterThan(0)
    }
    expect(DSH_PRESETS.some((preset) => ['macro-event-analyst', 'news-sentiment-analyst', 'daily-brief-editor'].includes(preset.id))).toBe(false)
  })

  it('技能指向真实存在的 SKILL.md 目录（每一本都要查，不是只看第一本）', () => {
    const skillsRoot = repoSkills
    for (const preset of DSH_PRESETS) {
      const dirs = preset.skillDirs ?? (preset.skillDir === undefined ? [] : [preset.skillDir])
      for (const dirName of dirs) {
        const productDir = join(skillsRoot, dirName)
        const dir = [productDir, ...capabilitySkillsRoots.map((root) => join(root, dirName)), join(sharedSkillsRoot, dirName), join(platformSkillsRoot, dirName)]
          .find((candidate) => existsSync(join(candidate, 'SKILL.md'))) ?? join(sharedSkillsRoot, dirName)
        expect(readFileSync(join(dir, 'SKILL.md'), 'utf8').length, `${preset.id} 的 ${dirName}`).toBeGreaterThan(0)
      }
    }
  })

  it('生成的块：五条 insert、每条都有 persona、技能行只在给了 skillsRoot 时出现', () => {
    const withSkills = buildPresetBlock({ skillsRoot: '/x/skills', sharedWritingBlock: SHARED })
    expect(withSkills).toContain(PRESET_BLOCK_BEGIN)
    expect(withSkills).toContain(PRESET_BLOCK_END)
    // 角色预置 N 条 + 1 条频道只读 preset
    expect((withSkills.match(/name: '@deepseek-ai\/dsh-agent-preset'/g) ?? []).length).toBe(DSH_PRESETS.length + 1)
    // persona 只挂在角色上；频道那条**故意不挂**（挂了 ds-bot 判 fits=false）
    expect((withSkills.match(/name: '@deepseek-ai\/dsh-persona'/g) ?? []).length).toBe(DSH_PRESETS.length)
    // 技能只挂角色
    expect((withSkills.match(/dsh-skill-filesystem/g) ?? []).length).toBe(DSH_PRESETS.length)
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

  it('压缩阈值写进 profile 级：thresholdRatio 0.5／headroom 65536／maxTokens 131072', () => {
    // 用户 2026-12-12：配置一律不动，压缩 0.5 留着（对 bot 会话不生效也无害，别再动它）。
    const block = buildPresetBlock({ sharedWritingBlock: '共用写法' })
    expect(block).toContain('- id: compaction-basic')
    expect(block).toContain('thresholdRatio: 0.5')
    expect(block).toContain('headroomTokens: 65536')
    expect(block).toContain('compactionRetries: 1')
    expect(block).toContain('maxTokens: 131072')
  })
})

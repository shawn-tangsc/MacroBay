import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { BYPASS_DATA_GUARD } from '@platform/desktop/main/bypassEmbed/bypassEmbedPresets'

import { ANALYST_SHARED_WRITING_HEADING, renderAnalystSharedWritingBlock } from '../../contracts/analystSharedWriting'
import { renderPublicationWritingBlock } from '../../contracts/publicationWriting'
import {
  AGENT_ROLE_SEAL, AGENT_ROLE_SEED_VERSION, agentRoleOf, agentRoles, agentRoleTableDigest, allAgentRoles,
  RESERVED_ZODIAC_KEYS, WRITER_ID_BY_STYLE, deputyRoles, writerRoles
} from '../../contracts/agentRoles'
import { MODULE_ZODIAC } from '../../contracts/analysisDshRoles'
import { marketIntelligenceAgents } from '../../contracts/productAgents'
import { marketIntelligenceSkills } from '../../contracts/agentSkills'
import { analysisPosterModuleBadges, analysisPosterNonModuleBadges } from '../../desktop/pages/intelligence/analysisPosterBadges'
import { intelligenceAgentCapabilities } from '../../service/intelligence/agent-capabilities/capabilityCatalog'
import { BYPASS_PRESETS } from '@platform/desktop/main/bypassEmbed/bypassEmbedPresets'
import { buildRosterPlans, ENABLED_ROSTER_IDS } from '@platform/desktop/main/bypassEmbed/bypassEmbedDsBotRoster'
import { createAgentStoreState } from '@platform/ai/agent-platform/store/agentStore'
import { mergeAgentStoreSeeds } from '@platform/ai/agent-platform/store/agentPersistentStore'
import { seededInstructionsHash } from '@platform/ai/agent-platform/store/agentSeedInstructions'

import { buildZodiacAgentSeed, legacyZodiacPersonaPrefixes } from './zodiacAgentSeed'
import { createProductAgentSeed as createOxSeed } from './zodiac/ox'

/**
 * 十二生肖智能体（用户 2026-12-05：注册 12 个，做成通用方式）。
 *
 * 五条反向（改回即红）：不是 12 行；生肖或 emoji 重复；emoji 与徽记表不是同一枚；
 * 某个 skillId 没有 SKILL.md；toolIds 里出现写工具。
 */
const SKILLS_DIR = join(import.meta.dirname, '..', 'skills')

describe('小弟命名：名＋姓，姓随主人（用户 2026-12-11）', () => {
  it('申猴=尾、丑牛=角、巳蛇=鳞；名字以姓开头即红', () => {
    const surnameOf: Record<string, string> = { 'zodiac-monkey': '尾', 'zodiac-ox': '角', 'zodiac-snake': '鳞' }
    for (const role of deputyRoles) {
      const surname = surnameOf[role.ownerAgentId ?? '']
      expect(surname, `${role.agentId} 的主人不在这条规则里`).toBeDefined()
      const name = role.zh
      expect(name.startsWith(surname!), `${role.agentId} 把姓写在前面了（应为 名＋姓）`).toBe(false)
      expect(name.endsWith(surname!), `${role.agentId} 姓不在第二个字`).toBe(true)
      // title = 名 ＋ · ＋ 职责
      expect(role.title.startsWith(`${name} · `), `${role.agentId} title 与名字不一致`).toBe(true)
    }
    // 具体两只：青尾 / 墨尾（不是 尾青 / 尾墨）
    const monkey = deputyRoles.filter((role) => role.ownerAgentId === 'zodiac-monkey')
    expect(monkey.map((role) => role.zh).sort()).toEqual(['墨尾', '青尾'])
  })
})

describe('分组形态与分类（用户 2026-12-11）', () => {
  it('owner 跟主人同组、deputy 自成一组；分类是四值闭集', () => {
    for (const role of writerRoles) {
      expect(role.groupKind, `${role.agentId} 应是 owner`).toBe('owner')
      expect(role.ownerAgentId, `${role.agentId} 缺主人`).toBe('zodiac-snake')
    }
    for (const role of deputyRoles) {
      expect(role.groupKind, `${role.agentId} 应是 deputy`).toBe('deputy')
      // 跟随谁：丑牛两只 → zodiac-ox；申猴两只 → zodiac-monkey。
      const owner = role.agentId.startsWith('zodiac-monkey-') ? 'zodiac-monkey' : 'zodiac-ox'
      expect(role.ownerAgentId, `${role.agentId} 归属不对`).toBe(owner)
      // 分类闭集：加第五档要走契约变更。
      expect(['evidence', 'verify', 'fetch', 'digest'], `${role.agentId} 分类不在闭集`).toContain(role.category)
      // 常驻：侧栏能看见（2026-12-11）。
      expect(role.seedOnStartup, `${role.agentId} 应常驻`).toBe(true)
      // 出网：取证/取数要 web_fetch + web_search；校验/提炼一个外网都不给。
      if (role.category === 'evidence' || role.category === 'fetch') {
        expect([...(role.builtinTools ?? [])].sort(), `${role.agentId} 缺出网工具`).toEqual(['web_fetch', 'web_search'])
      } else {
        expect(role.builtinTools ?? [], `${role.agentId} 不该有出网工具`).toEqual([])
      }
    }
  })
})

describe('十二生肖智能体', () => {
  it('is exactly twelve rows, one per animal, with no duplicate key or emoji', () => {
    expect(agentRoles).toHaveLength(12)
    expect(new Set(agentRoles.map((role) => role.zodiacKey)).size).toBe(12)
    expect(new Set(agentRoles.map((role) => role.emoji)).size).toBe(12)
    expect(new Set(agentRoles.map((role) => role.agentId)).size).toBe(12)
    expect(new Set(agentRoles.map((role) => role.order)).size).toBe(12)
    // 干支名与英文名也不许撞（英文只用动物名）。
    expect(new Set(agentRoles.map((role) => role.zh)).size).toBe(12)
    expect(new Set(agentRoles.map((role) => role.en)).size).toBe(12)
  })

  it('takes every emoji from the badge table, and keeps the three unmounted animals unmounted', () => {
    const badgeEmoji = new Map<string, string>([
      ...Object.entries(analysisPosterModuleBadges as Readonly<Record<string, { emoji: string }>>),
      ...Object.entries(analysisPosterNonModuleBadges as Readonly<Record<string, { emoji: string }>>)
    ].map(([key, badge]) => [key, badge.emoji]))
    for (const role of agentRoles) {
      const reserved = RESERVED_ZODIAC_KEYS[role.zodiacKey]
      if (reserved !== undefined) {
        // 🐴 午马（复盘）、🐷 亥猪（看行情）、🐍 巳蛇（审稿发帖）：角色已定、徽记键还没挂。
        expect(role.emoji, role.zodiacKey).toBe(reserved[0])
        expect(badgeEmoji.has(role.zodiacKey), `${role.zodiacKey} 不该已经在徽记表里`).toBe(false)
        continue
      }
      /**
       * **徽记跟的是「这一档的作者」，不是「与模块同名的那个生肖」**（2026-12-10，69564d82a）：
       * 日历发布解读从辰龙移交丑牛之后，`macro-calendar` 这个模块键的徽记是丑牛 🐂，
       * 而角色表里 `macro-calendar` 那一条仍是辰龙 🐉——它是**生肖身份**，不随署名改。
       * 所以这里按 `MODULE_ZODIAC` 解析作者：映射指到别家时，徽记必须等于**作者**的徽记。
       * 红证：把 `macro-calendar` 的徽记改回 🐉 → 本用例红（徽记与作者对不上）。
       */
      const authorKey = MODULE_ZODIAC[role.zodiacKey] ?? role.zodiacKey
      const author = agentRoles.find((candidate) => candidate.zodiacKey === authorKey)
      expect(author, `${role.zodiacKey} 的作者不在角色表里`).toBeDefined()
      expect(badgeEmoji.get(role.zodiacKey), `${role.zodiacKey} 不在徽记表里`).toBe(author!.emoji)
    }
  })

  it('has a real SKILL.md for every skill on every row, and only read tools', () => {
    // 目录里的 id 是字面量联合，这里按字符串查（未知 id 查出来就是 undefined，正是要断的）。
    const kinds = new Map<string, string>(intelligenceAgentCapabilities.map((entry) => [entry.id as string, entry.kind as string]))
    const registeredSkills = new Set(marketIntelligenceSkills.map((skill) => skill.id))
    for (const role of agentRoles) {
      expect(role.skillIds.length, `${role.agentId} 一本技能都没挂`).toBeGreaterThan(0)
      for (const skillId of role.skillIds) {
        const dir = skillId.replace(/-skill-v\d+$/u, '')
        // 每一本都要有实体：缺一本即红，不是只看第一本。
        expect(existsSync(join(SKILLS_DIR, dir, 'SKILL.md')), `${role.agentId} 缺 ${dir}/SKILL.md`).toBe(true)
        // 每一本都要真的注册过：挂了个不存在的技能同样红。
        expect(registeredSkills.has(skillId), `${role.agentId} 挂的 ${skillId} 没在 agentSkills.ts 注册`).toBe(true)
      }
      expect(role.toolIds.length).toBeGreaterThan(0)
      for (const toolId of role.toolIds) expect(kinds.get(toolId), `${role.agentId} 的 ${toolId}`).toBe('read')
    }
    // 一条兜底：能力目录里所有非 read 的 id 一个都不许出现在任何一行。
    const writeIds = new Set([...kinds].filter(([, kind]) => kind !== 'read').map(([id]) => id))
    for (const role of agentRoles) for (const toolId of role.toolIds) expect(writeIds.has(toolId)).toBe(false)
  })

  it('母本挂到写手与审稿手里：巳蛇与四写手都注册了 publish-playbook-skill-v1', () => {
    for (const agentId of ['zodiac-snake', 'publish-writer-qinglin', 'publish-writer-molin', 'publish-writer-jinlin']) {
      const role = allAgentRoles.find((entry) => entry.agentId === agentId)!
      expect(role.skillIds, agentId).toContain('publish-playbook-skill-v1')
      // 断在注册表上：光挂名字、没登记或没实体都会红。
      expect(marketIntelligenceSkills.some((skill) => skill.id === 'publish-playbook-skill-v1'), 'playbook 未注册').toBe(true)
      expect(existsSync(join(SKILLS_DIR, 'publish-playbook', 'SKILL.md')), 'playbook 缺 SKILL.md').toBe(true)
    }
    // 选题与素材都不写稿：不挂母本（也省 token）。
    for (const agentId of ['publish-material-canglin', 'publish-writer-bailin']) {
      expect(allAgentRoles.find((entry) => entry.agentId === agentId)!.skillIds, agentId).not.toContain('publish-playbook-skill-v1')
    }
    // 墨鳞人设不再教「讲机制」：站在读者位置说代价与时间压力。
    const molin = allAgentRoles.find((entry) => entry.agentId === 'publish-writer-molin')!
    expect(molin.description).toContain('站在读者的位置')
    expect(molin.description).not.toContain('讲机制')
    expect(molin.personaLine ?? '').not.toContain('讲机制')
  })

  it('builds instructions as three parts: guardrail, one line to its own skill, the shared writing block', () => {
    for (const role of agentRoles) {
      const instructions = buildZodiacAgentSeed(agentRoleOf(role.agentId), [], 'zh-CN').agents![0]!.instructions ?? ''
      expect(instructions.startsWith(BYPASS_DATA_GUARD), role.agentId).toBe(true)
      // ② 一句话 + 指向该行**每一本** skill（少一本即红）。
      for (const skillId of role.skillIds) {
        expect(instructions).toContain(skillId.replace(/-skill-v\d+$/u, ''))
      }
      // ③ 写法段来自唯一来源，不是手抄。发帖角色带的是发帖写法，且**不许**带六个小标题那套。
      const publication = role.skillIds.includes('publish-write-skill-v1')
      if (publication) {
        expect(instructions, role.agentId).toContain(renderPublicationWritingBlock())
        expect(instructions, role.agentId).not.toContain(ANALYST_SHARED_WRITING_HEADING)
        expect(instructions, role.agentId).not.toContain('判断前提、因果链')
      } else {
        expect(instructions).toContain(renderAnalystSharedWritingBlock())
      }
      // 名称、头像、顺序都从表里来。
      const agent = buildZodiacAgentSeed(agentRoleOf(role.agentId), [], 'zh-CN').agents![0]!
      expect(agent.name).toBe(role.title)
      expect(agent.orderKey).toBe(role.order)
      expect(agent.configuration?.avatar).toBe(role.emoji)
    }
  })

  it('registers the twelve from the table and leaves the four existing agents untouched', () => {
    const ids = marketIntelligenceAgents.map((agent) => agent.id)
    // 既有四条：一个字段都不动（用户 2026-12-05：宏观事件分析师、舆情分析师暂时不要删）。
    expect(ids).toEqual(expect.arrayContaining(['crypto-market-analyst', 'macro-event-analyst', 'news-sentiment-analyst', 'daily-brief-editor']))
    // 2026-12-10 加：日历取证员（一次性任务）在四条内置助手与 12 生肖之外，单独一只。
    // 手写的那几条（不在角色表里）＋ 全表：数字从来源算，不写死。
    const handWritten = ids.filter((id) => !allAgentRoles.some((role) => role.agentId === id))
    expect(handWritten).toHaveLength(5)
    expect(ids).toHaveLength(handWritten.length + allAgentRoles.length)
    for (const role of agentRoles) {
      const registered = marketIntelligenceAgents.find((agent) => agent.id === role.agentId)
      expect(registered, role.agentId).toBeDefined()
      expect(registered!.skillIds).toEqual([...role.skillIds])
      expect(registered!.toolIds).toEqual([...role.toolIds])
      expect(registered!.seedModule).toBe(`./agents/agents/zodiac/${role.agentId.replace(/^zodiac-/u, '')}`)
      expect(registered!.seedOnStartup).toBe(true)
    }
    // 反过来：除既有四条之外，注册表里每条都必须是表里的一行（手写第二份即红）。
    const tableIds = new Set(allAgentRoles.map((role) => role.agentId))
    for (const id of ids) {
      // 四个内置助手 + 日历取证员（2026-12-10，一次性任务）都是 12 行表之外的**已知**非生肖智能体。
      if (['crypto-market-analyst', 'macro-event-analyst', 'news-sentiment-analyst', 'daily-brief-editor',
        'calendar-evidence-scout'].includes(id)) continue
      expect(tableIds.has(id), `${id} 不在角色表里`).toBe(true)
    }
  })

  it('发帖角色的旁路 persona 带同一份发帖写法，其余角色不带', () => {
    for (const role of agentRoles) {
      const preset = BYPASS_PRESETS.find((entry) => entry.id === role.agentId)!
      const persona = preset.personaPrefix
      const publication = role.skillIds.includes('publish-write-skill-v1')
      if (publication) {
        // 六条规则必须在 persona 里：DS Bot 读的是这一份，不是产品库那份。
        expect(persona, role.agentId).toContain('publish-write')
        expect(persona, role.agentId).toContain('不得套用')
        expect(persona, role.agentId).toContain('形态硬约束')
        // 交付形态也在旁路 persona 里（DS Bot 读的是这一份）：不交半稿与过程。
        expect(persona, role.agentId).toContain('不交半稿')
      } else {
        expect(persona, role.agentId).not.toContain('不得套用')
        expect(persona, role.agentId).not.toContain('形态硬约束')
      }
    }
  })

  it('发帖 persona 带「先判传导」；审稿 skill 把无传导写方向判为论证不成立', () => {
    const snake = BYPASS_PRESETS.find((entry) => entry.id === 'zodiac-snake')!
    // 无传导时禁写方向/动作/失效条件——这条必须进 DS Bot 读的那份 persona。
    expect(snake.personaPrefix).toContain('先判传导')
    expect(snake.personaPrefix).toContain('无传导的帖子不写方向')
    const review = readFileSync(join(SKILLS_DIR, 'publish-review', 'SKILL.md'), 'utf8')
    expect(review).toContain('无传导的新闻里出现方向、动作或失效条件')
    expect(review).toContain('argument-unsound')
    // 方向与来源一致、但与当日已发生事实矛盾（价格在涨却写正在崩）同样退回。
    expect(review).toContain('与当日已发生的事实矛盾')
    expect(review).toContain('先过三条铁律')
    // 通篇读不出爆点 = 退回重写（按论证问题处理，不当文笔问题）；回执六项缺一项也是 argument-unsound。
    expect(review).toContain('没有爆点')
    expect(review).toContain('交付回执六项')
  })

  it('写文章/选题技能带齐新判据：五段结构、禁元叙述、入口路由', () => {
    const write = readFileSync(join(SKILLS_DIR, 'publish-write', 'SKILL.md'), 'utf8')
    // 用户 2026-12-09 指出的稿子问题：元叙述开头、报告式收尾、结尾自述 → 五段结构。
    expect(write).toContain('不许写元叙述')
    expect(write).toContain('六段')
    expect(write).toContain('旧「五段」说法作废')
    // 用户 2026-12-09：五段可以短、不可以缺；无传导时第 4 段写「值得盯哪个节点」而不是空着。
    expect(write).toContain('至少一句')
    expect(write).toContain('值得盯哪个节点')
    expect(write).toContain('预判')
    expect(write).toContain('目标价只引用')
    expect(write).toContain('不许自己算')
    expect(write).toContain('结尾一句')
    expect(write).toContain('先判传导')
    // 用户 2026-12-09：「说人话」那九条太抽象，要给能逐条对照的句式清单。
    // 2026-12-14 用户要求抽成独立技能 plain-speech、所有 AI 共用——清单只许住在那本里，
    // publish-write 只留指针（两份正文并存＝改一处不会改到另一处）。
    const plainSpeech = readFileSync(join(SKILLS_DIR, 'plain-speech', 'SKILL.md'), 'utf8')
    expect(plainSpeech).toContain('式5')
    expect(plainSpeech).toContain('值得注意的是')
    expect(plainSpeech).toContain('R92')
    expect(plainSpeech).toContain('R94')
    expect(write).toContain('`plain-speech`')
    expect(write, 'publish-write 不许留有第二份式表正文').not.toContain('| **式5 套话连接词**')
    // 用户 2026-12-09 → 2026-12-15 改口：身份仍要读得出来，但**不再要求第一人称**；
    // 第一人称不许冒充从业者／持仓者（「我手里就压着一批…」「我就是做市的」「我是矿工」）。
    // 断言到具体那条、具体反例句与审稿判据：只断「R95」会被小节标题满足，等于假绿。
    expect(write).toContain('R95 身份读得出来')
    expect(write).toContain('不许用第一人称冒充')
    expect(write).toContain('「我就是做市的」')
    expect(write).toContain('R99 审稿判据')
    expect(write).toContain('不许再以「全篇找不到第一人称处境句」为由退回')
    expect(write, 'R95 的第一人称硬要求必须已撤').not.toContain('每条帖子**至少一句第一人称的处境句**')
    expect(write, '旧的持仓范例不许留着被照抄').not.toContain('我手里那批 2017 年的老地址')
    // 同一句要求必须也写进发帖角色的 instructions（契约那份），不只住在技能里。
    expect(renderPublicationWritingBlock()).toContain('不许用「我」冒充从业者或持仓者')
    // 外部写法样本只吸收技法：数字要带参照、动作只能转述（断在正文使用处，不断编号）。
    expect(write).toContain('至少给一个参照')
    expect(write).toContain('只能转述来源角色的动作')
    // 红线：技能里不许出现真人姓名或账号名。
    expect(write).not.toContain('老潘')
    expect(write).not.toContain('@pwt2011')
    expect(write).not.toContain('熬鹰')
    expect(write).not.toContain('马斯克')
    // 用户 2026-12-09：五年后的风险不许写成「这波抛压」——时间尺度不许压缩。
    expect(write).toContain('时间尺度不许压缩')
    expect(write).toContain('五年后的风险不许写成')
    // 用户 2026-12-09 改口：口语与轻粗口放开但有上限；可核的量与带条件的推演照旧，但不挂在第一人称上。
    expect(write).toContain('不再卡「一篇 ≤2 处」')
    expect(write).toContain('推演句')
    expect(write).toContain('必须带推算条件')
    // 用户 2026-12-15：第一人称收窄到只剩一种（读者本人给的真实经历），旧的「三种」作废。
    expect(write).toContain('R107 第一人称只有一种写法')
    expect(write).not.toContain('第一人称只有三种写法')
    // 用户 2026-12-09：夸张只修饰情绪，不修饰事实；口语化问句必须落在具体对象上。
    expect(write).toContain('夸张只许修饰情绪')
    expect(write).toContain('把夸张词去掉，那句话还是不是事实')
    expect(write).toContain('必须落在具体对象上')
    // 用户 2026-12-09：把话说满也是 AI 味——自我澄清、替读者反驳、边界全交代。
    expect(write).toContain('不许自我澄清')
    expect(write).toContain('靶子')
    expect(write).toContain('「说全」不等于「说清楚」')
    // 用户 2026-12-09：规则是写之前对照的，不是写给读者的——敢下判断、不留后路，但方向仍来自角色。
    expect(write).toContain('敢下判断')
    expect(write).toContain('不是自己造方向')
    expect(write).toContain('准确性 ≠ 防守')
    // 用户 2026-12-09 总则：数据不能错／观点可以错／观点必须与事实有关；任一条不满足整篇不合格。
    expect(write).toContain('数据不能错')
    expect(write).toContain('观点可以错')
    expect(write).toContain('观点必须与事实有关')
    expect(write).toContain('任一条不满足，整篇不合格')
    // 用户 2026-12-09：115 条没人背得下来，压成一页——照着写用这页，出问题才查编号。
    expect(write).toContain('没写完，不要读后面')
    expect(write).toContain('写之前五问')
    expect(write).toContain('交之前五查')
    expect(write).toContain('以这一页的顺序为准')
    // 用户 2026-12-10 → 2026-12-15：帖子里的「我」既不是转发它的频道，也不是编出来的从业者／持仓者。
    expect(write).toContain('帖子里的「我」既不是频道，也不是编出来的身份')
    // 断 R118 正文里那对反例整句：只断「我起了一卦」会被审稿对照那一行满足（假绿）。
    expect(write).toContain('不写「我起了一卦」「我这边收到一条」')
    expect(write).toContain('也不许冒充从业者／持仓者')
    // 用户 2026-12-10「署名是最没用的」：正文不挂来源标注行；防冒充那一半（不许是频道 bot）仍在。
    expect(write).toContain('正文末尾没有任何署名')
    expect(write).toContain('不许是频道 bot')
    expect(write).not.toContain('观潮 · 今日帖')
    expect(write).not.toContain('观潮编辑部')
    // 用户 2026-12-10：标题不按定义写（只有事件、没有情绪冲击）——两件齐，缺一不合格。
    // 断「两件齐、缺一不合格」整句：只断「两件齐」会被下面的例句「两件齐＝…」满足（假绿）。
    expect(write).toContain('两件齐、缺一不合格')
    expect(write).toContain('按汉字计')
    // 用户 2026-12-10：每篇都「卧槽」会变成新的模板腔——情绪优先落具体代价，感叹词不是每篇都用。
    expect(write).toContain('情绪优先落在具体代价上')
    expect(write).toContain('不是每篇都用')
    // 用户 2026-12-10：钩子加「二选一决策句」；末尾带 3–6 个相关话题标签（可选，蹭无关热词不合格）。
    // 每条都断文件里唯一的那一句（「3–6 个」在检查单里也有第二处，不断它）。
    expect(write).toContain('二选一决策句')
    expect(write).toContain('重仓赌命')
    expect(write).toContain('都必须是读者真会做的选择')
    expect(write).toContain('与内容真相关（正文里真出现过的标的')
    expect(write).toContain('都不算六段')
    expect(write).toContain('不靠删标签侥幸')
    // 用户 2026-12-10：表情可以让眼睛歇一下，但不能替读者想——3–6 个、只在段首与结论前、不代替词、不冒充分节。
    // 断言只挑文件里唯一的那几句（「3–6 个」「emoji 代替词」在 R119／审稿对照里也有第二处）。
    // 2026-12-14 这条断言的措辞与技能已不一致（HEAD 上就是红的）：技能把 R120 改成
    // 2026-12-15 07:38 用户又强调「表情是可以很好的表达情绪的一种表现形式」：
    // 「余味」把表情说轻了，改成「表达情绪的一种形式」，旧说法反向钉住。
    expect(write).toContain('表情是表达情绪的一种形式')
    expect(write).not.toContain('表情是情绪的余味')
    const playbookSkill = readFileSync(join(SKILLS_DIR, 'publish-playbook', 'SKILL.md'), 'utf8')
    expect(playbookSkill).toContain('表情是表达情绪的一种形式')
    expect(playbookSkill).not.toContain('表情是情绪的余味')
    // 2026-12-15：身份那条硬要求在 playbook 里也撤了——两本一起改，否则留下第二个出处。
    expect(playbookSkill).toContain('不用「我」冒充从业者或持仓者')
    expect(playbookSkill).not.toContain('身份句：**至少一句第一人称处境**')
    // 用户 2026-12-15 07:28「观点评论文写的时候，适当的加上表情，懂了吗？」：
    // 口径从「可选、0 个也不退」改成「必须适当加」，且不因超过 3 处退回（12-14 那版作废）。
    // 断在动作句上，不断「表情」二字——它在三本里出现太多次，断它必假绿。
    expect(write).toContain('必须适当加表情')
    expect(write).toContain('通篇没有表情')
    expect(write).not.toContain('一个都没有不许退')
    expect(write).not.toContain('表情超过 3 处')
    const reviewSkill = readFileSync(join(SKILLS_DIR, 'publish-review', 'SKILL.md'), 'utf8')
    expect(reviewSkill).toContain('通篇没有表情')
    expect(reviewSkill).not.toContain('一个表情都没有不许退')
    // 表情口径在 2026-12-15 又改了一次（1–3 处、0 个不退回 → 必须适当加、不硬卡数量）：
    // 断在新判据上，不把「一篇 **1–3 处**」塞回来保绿——那正是这一轮作废的旧口径。
    expect(write).toContain('不替代表达')
    expect(write).toContain('分析分节换了个脸')
    expect(write).toContain('同一个 emoji 连用三次以上')
    expect(write).toContain('数量不硬卡')
    expect(write).not.toContain('一篇 **1–3 处**')
    // 「用 emoji 冒充结构」全文件唯一（审稿对照里是「冒充分节」，不是这句）——删掉它必须红。
    expect(write).toContain('用 emoji 冒充结构')
    // 用户 2026-12-11「五段的骨头＋人写的肉」：开头从具体事与日期进、短判断可单独成段、长短句交替、收在可核节点。
    expect(write).toContain('长短句交替')
    expect(write).toContain('不许连续三段都这样')
    expect(write).toContain('单独成行只是排版')
    // 用户 2026-12-11：三套版面是写法档位、不是角色；白鳞是一问答候选，不建人。
    // 用户 2026-12-11：写手做成真 bot（一帖一群的群成员必须是 bot），旧句「档位不是角色」已作废。
    // 2026-12-12 银鳞进来：五只写手，深评那本单列（一种写法＝一本技能＋一只小弟）。
    // 2026-12-14 用户定：体裁只有一个（观点评论），写手只有一只；旧三档（快讯/深度/盘口）作废。
    expect(write).toContain('体裁：只有一个')
    expect(write).toContain('写手只有一只')
    expect(write).toContain('篇幅不设档')
    expect(write).toContain('我们只写观点评论')
    // 标题：给方向与锋芒、不把结论说死；可夸张到极致，唯一剩下的边界是不许把事件换成另一件事。
    expect(write).toContain('标题给方向与锋芒')
    expect(write).toContain('不把结论说死')
    expect(write).toContain('标题可以不给数')
    expect(write).toContain('正文必须给准数')
    expect(write).toContain('可以夸张到极致')
    expect(write).toContain('不许把事件本身换成另一件事')
    expect(write).toContain('情绪清单')
    expect(write).toContain('publish-deep-review')
    expect(write).toContain('白鳞 · 选题')
    expect(write).toContain('WRITER_ID_BY_STYLE')
    expect(write).toContain('给 3 个观点候选，各一句，标依据')
    expect(write).toContain('不进结构化字段名、不进 `actor_key`')
    expect(write).toContain('身份句不占一段')
    expect(write).toContain('不许升华、不许总结全文')
    expect(write).toContain('标题与首句分工不同')
    // 2026-12-12 真机：巳蛇给青鳞的 brief 自己写了内部名和「你说了算」——写手只读 brief，不读规则。
    expect(write).toContain('R133 编辑只给「写什么」，不给「怎么写」')
    expect(write).toContain('brief 越界，等于编辑替写手犯规')
    // 2026-12-12：发布前必过的六问放技能最前面，与群公告同一份（同一字符串，别处只引用）。
    expect(write).toContain('发稿前必过的七问')
    expect(write).toContain('七条全过才允许调 publish_channel_post。')
    // 2026-12-12 口径对齐：七问第 2、6 条必须覆盖「正文零出处」。
    expect(write).toContain('发稿前必过的七问')
    expect(write).toContain('且不是「据 XX 报道」通稿腔、正文里没有任何出处（媒体名／日期／链接）？')
    expect(write).toContain('6. 正文里有没有出处、内部角色名、栏目名、转引链？有就删。')
    expect(write).toContain('把研判换个说法发出去，等于没写')
    expect(write).toContain('说「你自己说了算」算不合格')
    // 2026-12-15 裁决：七问并入「交稿前那一章」的唯一一张清单（不再置顶），三条铁律留在第 0 章开工前。
    expect(write.indexOf('三条铁律')).toBeLessThan(write.indexOf('发稿前必过的七问'))
    // 七问必须在「第 4 章 交稿前自查」里，不许又漂回动笔前。
    expect(write.indexOf('第 4 章 交稿前自查')).toBeLessThan(write.indexOf('发稿前必过的七问'))
    // 2026-12-12 第一单真机四处不合格：出处带内部链、结尾推回读者、通稿腔开头、两段同义。
    expect(write).toContain('正文不写任何出处')
    expect(write).toContain('出处只进回执的「依据」项')
    expect(write).toContain('还是你自己说了算')
    expect(write).toContain('整句都不许有')
    expect(write).toContain('同一层意思占了两段')
    expect(write).toContain('出处与角色名，R27')
    expect(write).not.toContain('出处只留「媒体名＋日期」')
    expect(write).toContain('结尾有没有推回读者')
    // 只借写法不借门：禁词表/检查脚本/评分一律不进技能。
    expect(write).toContain('不引入任何禁词表')
    expect(write).toContain('R1–R134')
    // 旧句已改：一页检查单不再写「开头两句内给结果或冲突」。
    expect(write).not.toContain('开头两句内给结果或冲突')

    // 用户 2026-12-11：真实可以晒、编的不能写——本人在场只许三种写法，读者给的数字必须标来源并原样引用。
    expect(write).toContain('真实可以晒，编的不能写')
    expect(write).toContain('本人在场：只许可核处境')
    expect(write).toContain('这句里的数，用户给过吗')
    expect(write).toContain('不许加码程度')
    expect(write).toContain('读者本人给的数也算出处')
    expect(write).toContain('标成**读者自填**（`reader_entered`）')
    // R26 与 R119/R120 不许自相矛盾：旧文案「不用表情、不堆话题标签」必须已经改掉。
    expect(write).toContain('表情不用来')
    expect(write).not.toContain('R26 不用表情、不堆话题标签')
    // 用户 2026-12-10：正文里首次提标的也用 cashtag（X 会挂实时价）——$BTC／$NVDA，同一标的全文只带一次。
    expect(write).toContain('同一个标的全文只带一次')
    expect(write).toContain('不许 `$美联储`')
    expect(write).toContain('拿不准就不用 `$`')
    expect(write).toContain('标的用 `$CODE` 且全文只带一次')
    expect(write).toContain('末尾标签（可选）')
    expect(write).toContain('R1–R134')
    // 用户 2026-12-11：金融赛道唯一的价值是经济价值——读完要知道钱怎么办。
    // 别断「这对读者的钱意味着什么」：它在 R125、检查单、审稿对照里出现多次，断它必假绿。
    expect(write).toContain('金融赛道说到底就是提供经济价值')
    expect(write).toContain('那我该拿我的钱怎么办')
    expect(write).toContain('内容没有经济价值、标题再狠也是废话')
    expect(write).toContain('不喊单、不给仓位百分比')
    // 用户 2026-12-11：动笔前就问钱——观点候选与身份两步都要答「钱怎么办」。
    // 断唯一句：'按这个观点，读者的钱该怎么办' 在两本技能各出现两次，断它必假绿。
    expect(write).toContain('写不出「他在钱上关心什么」')
    // 用户 2026-12-11 收紧：R97 不再有「降级写事实帖」这个出口，换不出身份就这条不出。
    expect(write).toContain('换身份；换不出 → 这条不出')
    expect(write).toContain('有没有经济价值，R125、R126')
    // 用户 2026-12-11 收紧门槛：观点对目标读者没有经济价值 → 这条不出（不许降级事实帖）。
    // 断唯一句：'事实帖只有一种用途' 与 '这条不出' 都不唯一。
    expect(write).toContain('观点 × 目标读者没有经济价值 → 这条不出')
    expect(write).toContain('不降级成事实帖、不硬凑一句')
    expect(write).toContain('不许拿它当回避经济价值的出口')
    // 用户 2026-12-11 认可「经济价值」定义：四种形状至少占一种 + 四种不算。
    // 断唯一句：'四种形状至少占一种' 在 write 与 angle 各一次，单独断它会被别处满足。
    // 用户 2026-12-11 给了「废话」的定义与检查法（R127）：逐句删掉试一下，删了不影响就删。
    // 断唯一句：'删掉以后，读者对事情的理解' 与 '不许用代码做删除测试' 各出现两次（R127 正体＋审稿对照）。
    // 用户 2026-12-11 给了「开头第一句」的方法论：钩子＋核心事件，五种菜单挑一种（R121 段内）。
    // 2026-12-11 用户给的第三组开头形态（带浏览数据）：钩子菜单从五种扩到八种。
    // 2026-12-11 合并成一处：只四样（公式／八形态／八类词表／三条硬规矩），判据一条不许砍。
    // 2026-12-11 用户给「让文章有起伏」的方法论：R131 落—断—收。
    // 2026-12-11 R132 并入同一节：六步链条（六步的 1／3／6 就是落—断—收），不许写成两套。
    // 2026-12-11 用户补 R132 第 0 步：观点与 2–3 条论证必须在写文前定死。
    // 2026-12-11 五问落地（2669c86a7）：技能与代码逐字对齐，旧十问文案清零。
    // 2026-12-15 交付整段以「每一棒交付：四步」为准（旧「群内协作五步」随旧发帖链删除）。
    expect(write).toContain('不新增 per-step 模型参数')
    expect(write).not.toContain('Q0 闸')
    expect(write).not.toContain('Q0.5')
    expect(write).toContain('论证少于两条 ＝ 断言')
    expect(write).toContain('写到一半冒出新的论证')
    expect(write).toContain('是不是写前那张卡上的同样几条')
    expect(write).toContain('六步的 1／3／6 就是')
    expect(write).toContain('下一段有没有接上上一段留下的问题')
    expect(write).toContain('删掉某一段，这条线还在不在')
    expect(write).toContain('用同一件事上的反差把它打断')
    expect(write).toContain('「但是」本身不产生起伏')
    expect(write).toContain('把「断」那一句删掉')
    expect(write).toContain('短词不许单独成句')
    expect(write).toContain('对着读者说话优先')
    expect(write).toContain('只有标签没有事件')
    expect(write).toContain('对着读者说话，比喊给市场听有用')
    expect(write).toContain('事件里的人物')
    expect(write).toContain('钩子后面必须同句带核心事件')
    // 用户 2026-12-11：开头要听得出写的人此刻的心情；先定心情再选钩子，词自然出来。
    expect(write).toContain('能不能听出一个人的情绪')
    expect(write).toContain('身份句说「这是谁、他在承受什么」，开头的心情说')
    // 2026-12-11：传导从两态扩成三态（有／推演型／无），并补「缺读数先确认没取」与「判不清问辰龙一次」。
    // 断言避开会重复的「推演型」「这一跳是推的」。
    // 2026-12-11 用户：地缘/主权债/能源三类不许以「没直接提到币」拒稿，按推演型写链条。
    expect(write).toContain('不许以「离标的远」拒稿')
    // 2026-12-11 三类素材的读数口径与默认版面（舆情/AI分析核出的真库事实）。
    expect(write).toContain('美元只读 `dxy-synthetic`')
    expect(write).toContain('不许把它的旧值当今天')
    expect(write).toContain('不加第四个状态值')
    expect(write).toContain('影响不确定」也算合格')
    expect(write).toContain('事件 → 中间变量 → 对该标的的影响')
    expect(write).toContain('最后一跳缺读数')
    expect(write).toContain('没取就写「缺读数」＝不合格')
    expect(write).toContain('传导判不清 → 问辰龙一次')
    // 2026-12-11 用户补：宏观/政策/地缘默认先问辰龙（链条归对口角色，入口只定三态）；与「判不清才问」并存。
    expect(write).toContain('宏观／政策／地缘类素材默认先问辰龙')
    // 2026-12-12 用户定位纠正：判的对象是「这篇的目标读者」，不是币圈；币不是默认标的。
    // 断唯一句：'对这篇的目标读者' 全文件只在这里出现（R125 段），删改即红。
    expect(write).toContain('对这篇的目标读者')
    expect(write).toContain('该标的这一头的读数')
    expect(write).toContain('不是只有币才算钱')
    expect(write).toContain('「币」不是默认标的')
    expect(write).toContain('标的可以是美股、物流股、电商、矿工或币')
    expect(write).toContain('外包成本 → 毛利 → 与 UPS／FedEx 的定价竞争')
    // 领域不焊死在角色里：赛道可换，判据写成领域无关的那一句（金融只是当前配置）。
    expect(write).toContain('对目标读者在「他的关键量」上意味着什么')
    // 2026-12-12 真机 S1ER：结尾只有问句不等于给了判断；身份句不许加模板里没有的持仓结构。
    expect(write).toContain('问句不算判断')
    expect(write).toContain('判 `fabricated-identity` 退回')
    // 用户 2026-12-11 给了完整的「心情→语气词」六类表（整表替换旧示例表）；旧表不许残留。
    // 2026-12-11 补两条边界：圈内梗低频、深度版少用（防止词表被用过头）。
    expect(write).toContain('圈内梗低频')
    expect(write).toContain('家人们谁懂啊')
    expect(write).toContain('句末可加「啊／呢／吧」')
    expect(write).toContain('不许先挑一个语气词再往上套')
    // 用户 2026-12-11 改口：旧表的好词并进新表（不是整表替换），所以那条禁止旧表出现的反向断言删掉。
    expect(write).toContain('链条归对口角色')
    expect(write).toContain('心情不是作者自选')
    expect(write).toContain('由读者该有的感受反推出来')
    expect(write).toContain('钩子就不会是「来了来了」')
    expect(write).toContain('不许先套「卧槽」再找情绪')
    expect(write).toContain('词和心情对不对得上')
    expect(write).toContain('同一批推送里连续两篇')
    expect(write).toContain('是不是只剩「复盘及后续操作计划」')
    expect(write).toContain('不许把这套写成代码校验')
    expect(write).toContain('逐句删掉试一下')
    expect(write).toContain('MARA 和 Riot 是矿企')
    expect(write).toContain('把同一层意思说圆')
    expect(write).toContain('冲突时以 R127 为准')
    expect(write).toContain('逐句删一遍看有没有废话')
    expect(write).toContain('读者读完能做一个关于钱的决定')
    expect(write).toContain('不算经济价值的四种')
    expect(write).toContain('④ 用「可能」「也许」把话说虚')
    expect(write).toContain('你要是赌降息的仓位')
    expect(write).toContain('无传导也可以发，只要说明跟你钱包无关') // 作废句仍要在文里（说明被改写）
    // 一页检查单那半句也断上：不然删掉它用例照样绿（空转的验证）。
    expect(write).toContain('末尾若带 tag 是否 3–6 个且相关')
    expect(write).toContain('可机器一台都不存在')
    expect(write).toContain('含情绪＋事件')
    expect(write).toContain('情绪那半没写')
    // 用户 2026-12-10：素材是分析结论时，巳蛇照素材版式写回了报告——原料不等于成品模板。
    expect(write).toContain('素材是原料')
    expect(write).toContain('不继承版式')
    expect(write).toContain('分析语言要翻译')
    expect(write).toContain('没有照抄素材的分节')
    expect(write).toContain('把素材那五个分节名整段拿掉')
    expect(write).toContain('查完写回执六项')
    // 用户 2026-12-10：派单改成两轮问答——Q1 的答案手机原样投出（只交正文、纯文本），Q2 只交判断过程。
    // 每条都断正文里唯一的那句（「不写署名」在 R118 里也有，所以断「署名由殿侧在成稿之后单独加」）。
    // 用户 2026-12-11：交付形状改成分段问答（Q0–Q8），每问只交那一段、程序拼接。
    expect(write).toContain('每一棒交付：四步')
    expect(write).toContain('content 只放这一棒的交付物')
    expect(write).toContain('纯文本')
    // 用户 2026-12-10／12-11：出不了就回一行「不能：哪条没过＋一句原因」交回祖师爷（不投读者）；不写代号、不客套、不交半稿。
    expect(write).toContain('不能：哪条没过＋一句原因')
    expect(write).toContain('不写判据代号')
    expect(write).toContain('不写「抱歉」「稍后再试」')
    expect(write).toContain('不许交半稿')
    expect(write).toContain('不自己往频道投任何东西')
    expect(write).toContain('正文末尾没有任何署名')
    expect(write).toContain('自己再写一行署名')
    // 用户 2026-12-10 二次收口：交付形状改成「一次问完」——不再有「先答能、再等第二问」；正文不加任何前缀/标记。
    expect(write).toContain('其它一律按驳回')
    // 2026-12-14：三档与 style-defaulted 一并作废，写侧固定 form:'opinion-comment'。
    expect(write).toContain('没有三档兜底、也不再写')
    expect(write).toContain('你那条必须自己干净、复制即发')
    // 回执统一六项（第六项身份），同一件事不许两个数：正反两条断言一起钉住。
    expect(write).toContain('六项必须齐')
    expect(write).toContain('⑥ **身份**')
    expect(write).not.toContain('回执五项')
    const reviewText = readFileSync(join(SKILLS_DIR, 'publish-review', 'SKILL.md'), 'utf8')
    expect(reviewText).not.toContain('回执五项')
    // 2026-12-12 真机 S1ER：审稿要拦「结尾只有问句」与「编造作者身份/持仓」。
    expect(reviewText).toContain('fabricated-identity')
    expect(reviewText).toContain('结尾必须是判断，不是问句')
    // 用户 2026-12-09：观点可以由巳蛇自拟（含反共识）；放开的是来源，不是依据——
    // 正文可以狠，回执必须全（六项：爆点／判断／依据／反证／失效条件／身份）；正文不写「算我错」类失效条件句。
    expect(write).toContain('正文可以狠，回执必须全')
    expect(write).toContain('不许在回执里也挑')
    expect(write).toContain('不许冒用')
    expect(write).toContain('正文里不写失效条件')
    expect(write).toContain('正文给读者，回执给审稿')
    expect(write).toContain('六项必须齐')
    // 用户 2026-12-09 定目标：赚曝光量，不是转发新闻——一句话说不出凭什么叫人点开，就不发。
    expect(write).toContain('赚曝光量')
    expect(write).toContain('不是转发新闻')
    expect(write).toContain('凭什么叫人点开')
    expect(write).toContain('爆点只许从三处来')
    // 拿不到真实曝光数据：不许编「预计曝光 X」。
    expect(write).toContain('怎么验收（不接曝光数据）')
    expect(write).toContain('不做曝光仪表盘')
    expect(write).toContain('不接第三方统计')
    expect(write).toContain('不许编')
    // 用户 2026-12-09 已否掉接平台曝光数据：技能里不许再有「接平台接口／单独立项」这类尾巴。
    expect(write).not.toContain('就得接平台接口')
    expect(write).not.toContain('单独立项')
    const angle = readFileSync(join(SKILLS_DIR, 'publish-angle', 'SKILL.md'), 'utf8')
    expect(angle).toContain('四种形状至少占一种')
    expect(angle).toContain('一句第三人称处境')
    expect(angle).toContain('不硬挑、不降级成事实帖')
    expect(angle).toContain('事实帖不是回避经济价值的出口')
    expect(angle).toContain('空＝这条候选不成立')
    expect(angle).toContain('不许凑满三个')
    // 2026-12-12 真机：候选把三条事实塞进一整段「依据：…」，看着像满足 2–3 条，其实只算一条。
    expect(angle).toContain('①②③ 各占一行')
    expect(angle).toContain('一整段连写的「依据：……」只算一条')
    expect(write).toContain('①②③ 各占一行')
    expect(write).toContain('一整段连写的「依据：……」只算一条')
    // 点版面的例外：无传导事实帖可以用快讯；要写链条必须深度。
    expect(write).toContain('无传导、只讲')
    expect(angle).toContain('2–3 条论证')
    expect(angle).toContain('论证少于两条 = 断言 = 这个候选作废')
    expect(angle).toContain('不许凑数')
    expect(angle).toContain('B6 先答钱，再谈选哪条')
    // 2026-12-12 同口径：读数取该标的这一头，问辰龙也问这个标的。
    expect(angle).toContain('该标的这一头')
    expect(angle).toContain('不是默认标的')
    expect(angle).toContain('对**这个标的**有没有可验证的传导')
    // 2026-12-11：钱那一句由巳蛇在「取到」时补，不向角色追问（追问会破「取用上限两次」）。
    expect(angle).toContain('取到就写钱的那一句')
    expect(angle).toContain('不许为了这一句再向角色追问')
    // 入口四样 + 个股那一面：下游只读，不许自己再判。
    expect(angle).toContain('routedRole')
    expect(angle).toContain('priceRelevance')
    expect(angle).toContain('equityDimension')
    // 选题前置一关：写不出「凭什么叫人点开／转发」就不选它；观点可以自拟，但不许冒用角色结论。
    // 断 B5 正文里的判据句，不断小节标题——标题也含「能不能爆」，断它会假绿。
    expect(angle).toContain('这是比「值不值得写」')
    expect(angle).toContain('说不出一条爆点就换下一条')
    expect(angle).toContain('自拟观点')
    expect(angle).toContain('不许冒用')
  })

  it('感情饱满不止于「有情绪词」：站位、对峙与「急」要落在时间压力上（2026-12-15 用户）', () => {
    // 用户 2026-12-15 01:47／01:50 看了 01:33 那单（标题「完了，9 点三只永续空头交不封顶特殊分红资金费」）：
    // 「通篇感觉还是不够饱满」「也不够急」「完全站在急的，要来不及了来写的」——审正文写了「感情到位了」并放过它。
    // 判据要收紧到能识破「对答案式通过」：断在写手要做的动作与审稿要问的句子上，不断小节标题。
    const write = readFileSync(join(SKILLS_DIR, 'publish-write', 'SKILL.md'), 'utf8')
    const review = readFileSync(join(SKILLS_DIR, 'publish-review', 'SKILL.md'), 'utf8')
    const playbook = readFileSync(join(SKILLS_DIR, 'publish-playbook', 'SKILL.md'), 'utf8')

    // 动笔前先定站位：这单站在谁的位置说——不是缺词，是站错了位置。
    expect(write).toContain('站在谁的位置')
    expect(write).toContain('来不及了型')
    expect(write).toContain('公告讲解员')
    expect(write).toContain('遮住每段开头')

    // 第 4 章第 0 项：念一遍像公告摘要就重写（不复制母本判据）。
    expect(write).toContain('像公告摘要就重写')

    // 审正文：只指得出「某某词有情绪」而说不出哪一句替他疼/急，就是不饱满。
    expect(review).toContain('只指得出词不算')
    expect(review).toContain('替他在哪一步疼')

    // 母本反例二：把公告翻译成五段 + 急只落在词上，两件事并列写清。
    expect(playbook).toContain('反例二：把公告翻译成五段')
    expect(playbook).toContain('词到、急不到')
    expect(playbook).toContain('倒计时的句子链')

    // 用户 2026-12-15「来，直接列出来，每个情绪要怎么写的方法论」：七味逐一给写法，不是只列情绪名。
    // 断在每味的小节标题与那条公共前提上——只断「情绪」会被到处出现的情绪清单满足（假绿）。
    expect(playbook).toContain('5.10 每种情绪怎么写')
    expect(playbook).toContain('情绪不是形容词')
    expect(playbook).toContain('一篇一个主情绪')
    const emotions = ['痛', '惊', '怒', '急', '无奈', '兴奋', '悟']
    for (const emotion of emotions) {
      expect(playbook, `母本缺少「${emotion}」这一味的写法`).toContain(`### ${emotion}｜`)
    }
    // 指针要指到真正挂上、读得到的那一本：不许再写同目录里的旧文件名。
    expect(playbook).not.toContain('VIEWPOINT-PLAYBOOK')
    expect(write).not.toContain('VIEWPOINT-PLAYBOOK')
    expect(review).not.toContain('VIEWPOINT-PLAYBOOK')
    expect(write).toContain('`publish-playbook`')
    expect(review).toContain('`publish-playbook`')

    // 用户 2026-12-15 02:03「写文的人，产出要进粗话的」：不是「可带」，是产出一里要有真粗话；软话装骂不算。
    // 断在「要求」那句上，不断「脏话」这个词——它在本子里面出现太多次，断它必假绿。
    expect(write).toContain('正文里要有真粗话')
    expect(write).toContain('软话装骂')
    expect(playbook).toContain('要有真粗话')
    // 审稿：不因脏字退回，但通篇乖话、该骂没骂 → 缺情绪/不饱满退回。
    expect(review).toContain('该骂的地方没骂出来')

    // 用户 2026-12-15 02:11「每个人都有自己的写文风格…有自己风格口头禅的博文」：
    // 每只写手一套口头禅，写帖自然带出至少一处；审稿据此判「像不像这位写手写的」。
    // 断在每人的口头禅上（一人一句，缺一个就红），不只断标题——标题满足不了「五个人的口气真的不一样」。
    expect(write).toContain('写手的博主风格与口头禅')
    expect(write).toContain('至少一处自己的口头禅')
    expect(write).toContain('不改结构、数字、失效条件')
    for (const phrase of ['说白了', '先看数', '算给你看', '把时间拉长看']) {
      expect(write, `写手口头禅缺「${phrase}」`).toContain(phrase)
    }
    expect(review).toContain('像不像这位写手')
    expect(review).toContain('不因口头禅')

    // 用户 2026-12-15 02:13 收窄：只有写文的博主这样、只在写文时这样；选题与素材不在这套里。
    expect(write).toContain('只在写文章')
    expect(write).toContain('不在群聊')
    expect(write).not.toContain('这题能爆')
    expect(write).not.toContain('出处先给我')
    expect(review).toContain('只在写文章')

    // 用户 2026-12-15 02:21 纠正：「我说的是选题、素材要干净利落，写文的几个人，要有自己的风格」。
    // 干净利落加在选题与素材两本上；写手不统一腔调（各是各的声口）。
    const angle = readFileSync(join(SKILLS_DIR, 'publish-angle', 'SKILL.md'), 'utf8')
    const material = readFileSync(join(SKILLS_DIR, 'publish-material', 'SKILL.md'), 'utf8')
    expect(angle).toContain('干净利落')
    expect(material).toContain('干净利落')
    expect(material).toContain('能一句说完不说两句')
    expect(write).toContain('不统一腔调')
  })

  it('巳蛇是编辑部主任，不是某个垂直领域的编辑：职业素养写死、领域由输入决定', () => {
    const snake = agentRoles.find((role) => role.agentId === 'zodiac-snake')!
    // 用户 2026-12-12：巳蛇以后可能单独产品化，用户可能来自任何垂直领域——赛道不许焊进角色描述。
    for (const field of [snake.description, snake.personaLine ?? '']) {
      expect(field).not.toMatch(/金融|币|加密/)
    }
    // 判据本身留下：这条对它的目标读者有没有价值、能不能成热帖；代笔等于越位仍是职业素养。
    expect(snake.description).toContain('目标读者')
    expect(snake.description).toContain('成热帖')
    expect(snake.personaLine).toContain('不是某个固定领域')
    expect(snake.personaLine).toContain('代笔等于越位')
  })

  it('六只专职角色进角色表：真 bot、各挂一本写法、工具全 read、排在巳蛇之后', () => {
    // 用户 2026-12-11「十六就十六呀」：一帖一群的群成员必须是 bot，写法档位拉不进群。
    // 2026-12-12 银鳞（深评）进来 → 5（用户定「一种写法＝一本技能＋一只专门小弟」）。
    expect(writerRoles).toHaveLength(6)
    // 12 生肖 + 6 专职角色（写手 5 + 苍鳞素材 1） + 小弟（2026-12-11：丑牛取证/校验）
    expect(allAgentRoles).toHaveLength(agentRoles.length + 6 + deputyRoles.length)
    expect(deputyRoles).toHaveLength(4)
    const snake = agentRoles.find((role) => role.agentId === 'zodiac-snake')!
    for (const role of writerRoles) {
      // 各挂一本：快评三位挂 publish-write，深评银鳞挂 publish-deep-review（两种写法不共用一本）；
      // 苍鳞例外：素材 + 能力清单两本（2026-12-13 Chief 口径：md 与代码描述并存）。
      const allowed = ['publish-write-skill-v1', 'publish-deep-review-skill-v1', 'publish-material-skill-v1', 'capability-map-skill-v1', 'plain-speech-skill-v1', 'publish-playbook-skill-v1', 'publish-angle-skill-v1']
      for (const skillId of role.skillIds) expect(allowed, `${role.agentId} 挂了不认识的写法`).toContain(skillId)
      // 「一种写法＝一本技能」这条不变量只数**写法**：plain-speech 是说话规则，所有角色都挂（2026-12-14），不算体裁。
      // 母本与说话规则都不是「写法」：不计入这条不变量。
      const styleSkills = role.skillIds.filter((skillId) => skillId !== 'plain-speech-skill-v1' && skillId !== 'publish-playbook-skill-v1')
      if (role.agentId === 'publish-material-canglin') expect(styleSkills, '苍鳞：素材＋能力清单').toHaveLength(2)
      else expect(styleSkills, `${role.agentId} 只许挂一本写法`).toHaveLength(1)
      expect(role.order > snake.order, `${role.agentId} 应排在巳蛇之后`).toBe(true)
      expect(role.personaLine, `${role.agentId} 缺写法那一句`).toBeTruthy()
      // 写手不是生肖：不进十二格。
      expect(agentRoles.some((entry) => entry.agentId === role.agentId)).toBe(false)
      // 工具全 read：与发帖角色同一条守卫。
      const kinds = new Map(intelligenceAgentCapabilities.map((entry) => [entry.id as string, entry.kind as string]))
      for (const toolId of role.toolIds) expect(kinds.get(toolId), `${role.agentId}/${toolId}`).toBe('read')
    }
    // 深评那一只单独一本：体裁不同就不共用写法。
    expect(writerRoles.find((role) => role.agentId === 'publish-writer-yinlin')!.skillIds
      .filter((skillId) => skillId !== 'plain-speech-skill-v1'))
      .toEqual(['publish-deep-review-skill-v1'])
    // style → 写手 id 只有一处映射；白鳞不在里面（它对应候选那一步）。
    expect(WRITER_ID_BY_STYLE).toEqual({
      qinglin: 'publish-writer-qinglin',
      molin: 'publish-writer-molin',
      jinlin: 'publish-writer-jinlin'
    })
  })

  it('每个角色的 seedModule 文件都存在（路径是字符串，tsc 抓不到缺文件）', () => {
    // productAgents 里是 `./agents/agents/<zodiac|writer>/<key>` 这种字符串路径；
    // 少一个壳文件 tsc 全绿、启动时才炸。这里按同一规则还原路径并核对实体。
    const agentsDir = import.meta.dirname // 本文件就在 agents/agents 下，壳也在这里的子目录
    for (const role of allAgentRoles) {
      // 三种目录：生肖 zodiac/、写手 writer/、小弟 deputy/（2026-12-11 加）。
      // 小弟用**完整 agentId** 当文件名：`zodiac-monkey-fetch` 也是 zodiac- 开头，不能按前缀剥。
      const dir = role.groupKind === 'deputy'
        ? 'deputy'
        : role.agentId.startsWith('zodiac-')
          ? 'zodiac'
          : 'writer'
      const key = dir === 'deputy'
        ? role.agentId
        : role.agentId.replace(/^zodiac-/u, '').replace(/^publish-writer-/u, '').replace(/^publish-material-/u, '')
      expect(existsSync(join(agentsDir, dir, `${key}.ts`)), `${role.agentId} 缺壳文件 ${dir}/${key}.ts`).toBe(true)
    }
  })

  it('写手 id 只在 WRITER_ID_BY_STYLE 与角色表里出现，别处写死即红（Q0.5 解析必须读那张表）', () => {
    // 一处定义：技能、工作流、记录都不许各写一份 style→id。
    const roots = ['products/market-intelligence', 'platform/desktop/main']
    const allowedSuffixes = [
      '/products/market-intelligence/contracts/agentRoles.ts',
      '/agents/agents/zodiacAgents.test.ts',
      // 每个写手一个薄壳文件，壳里必须点名自己那一行（与十二生肖同形）。
      '/agents/agents/writer/'
    ]
    const root = join(import.meta.dirname, '..', '..', '..', '..')
    // 壳文件是「目录下任意文件」，用 includes；其余是两个精确文件，用 endsWith。
    const isAllowed = (path: string): boolean =>
      path.includes('/agents/agents/writer/') || allowedSuffixes.some((suffix) => path.endsWith(suffix))
    const hits: string[] = []
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) { walk(path); continue }
        if (!/\.tsx?$/u.test(entry.name) || path.endsWith('.test.ts') || path.endsWith('.test.tsx')) continue
        if (isAllowed(path)) continue
        const text = readFileSync(path, 'utf8')
        for (const writerId of Object.values(WRITER_ID_BY_STYLE)) {
          if (text.includes(writerId)) hits.push(`${path.replace(`${root}/`, '')}: ${writerId}`)
        }
      }
    }
    for (const sub of roots) walk(join(root, sub))
    expect(hits, `写手 id 被写死在映射表之外（应改为读 WRITER_ID_BY_STYLE）：\n${hits.join('\n')}`).toEqual([])
  })

  it('shows up in the bypass roster: presets and id list both follow this table', () => {
    // 「AI（直连）」那一栏显示的是旁路侧的 bot；预置与名单都由构建期脚本从这张表渲染，
    // 平台不手写第二份。缺一条生肖、或 name/order/skill 与表不一致，这条就红。
    expect(ENABLED_ROSTER_IDS.filter((id) => id.startsWith('zodiac-') && !id.includes('monkey-fetch') && !id.includes('monkey-digest'))).toHaveLength(12)
    for (const role of allAgentRoles) {
      const preset = BYPASS_PRESETS.find((entry) => entry.id === role.agentId)
      expect(preset, `${role.agentId} 不在旁路预置里`).toBeDefined()
      expect(preset!.name).toBe(role.title)
      expect(preset!.order).toBe(Number(role.order))
      expect(preset!.skillDir).toBe(role.skillIds[0]!.replace(/-skill-v\d+$/u, ''))
      expect(preset!.skillDirs).toEqual(role.skillIds.map((id) => id.replace(/-skill-v\d+$/u, '')))
      // 取数工具也必须跟着这张表：旁路 bot 靠这段文字知道「自己能用工具读数据」。
      expect(preset!.tools).toEqual([...role.toolIds])
      // 小弟（seedOnStartup: false）在预置里、但**不建常驻 bot**，所以不进名单；
      // 反过来 2026-12-11：名单里出现小弟才是红（它们派单时按 id 现建现用）。
      if (role.seedOnStartup === false) {
        expect(ENABLED_ROSTER_IDS, `${role.agentId} 不该常驻`).not.toContain(role.agentId)
        continue
      }
      expect(ENABLED_ROSTER_IDS, role.agentId).toContain(role.agentId)
    }
    // 反过来：名单里除手写那三条外，每条都必须是这张表里的一行（手写第二份即红）。
    const handWritten = new Set(['macro-event-analyst', 'news-sentiment-analyst', 'daily-brief-editor'])
    const tableIds = new Set(allAgentRoles.map((role) => role.agentId))
    for (const id of ENABLED_ROSTER_IDS) {
      if (handWritten.has(id)) continue
      expect(tableIds.has(id), `${id} 不在角色表里`).toBe(true)
    }
  })


  it('upgrades an unedited seeded agent to the publication copy: three skills, no report headings', () => {
    const seed = buildZodiacAgentSeed(agentRoleOf('zodiac-snake'), [], 'zh-CN')
    const seededAgent = seed.agents![0]!
    // 模拟一条上个版本 seed 出来的、读者没改过的记录：指令是旧文案，指纹记的是旧文案。
    const stored = {
      ...seededAgent,
      instructions: '你是「巳蛇 · 新闻编辑部」。按任务读 `publish-review` 那份 SKILL.md。',
      configuration: {
        ...seededAgent.configuration,
        seededVersion: 3,
        seededSignature: 'sig-v3',
        seededInstructionsHash: seededInstructionsHash('你是「巳蛇 · 新闻编辑部」。按任务读 `publish-review` 那份 SKILL.md。')
      }
    }
    const merged = mergeAgentStoreSeeds(createAgentStoreState({ agents: [stored] }), seed)
    const agent = merged.agents.find((entry) => entry.id === 'zodiac-snake')!
    // 三本技能都点到名。
    for (const skill of ['publish-angle', 'publish-write', 'publish-review']) {
      expect(agent.instructions, skill).toContain(skill)
    }
    // 报告体那套标题不再教它写。
    expect(agent.instructions).not.toContain('判断前提、因果链')
    expect(agent.instructions).not.toContain(ANALYST_SHARED_WRITING_HEADING)
    // 现行流程的判据随 seed 一起进 instructions，老安装升级后才拿得到（旧的分段问答已作废）。
    expect(agent.instructions).toContain('先判传导')
    expect(agent.instructions).toContain('不交半稿')
    expect(agent.instructions).toContain('不自己发')
    // 保留读者自己的设置：模型与头像不动。
    expect(agent.model).toBe(seededAgent.model)
    expect(agent.configuration?.avatar).toBe(seededAgent.configuration?.avatar)
  })

  it('adopts a v3 record whose persona is still ours, and leaves an edited one alone', () => {
    const role = agentRoleOf('zodiac-snake')
    const seed = buildZodiacAgentSeed(role, [], 'zh-CN')
    const seededAgent = seed.agents![0]!
    // 老记录的特征：没有指令指纹，只有版本与摘要；开头正是我们 v3 写的那句，
    // 后半段是**更早一版**的写法段（历史版本不逐字重算，只认开头）。
    const legacyText = `${legacyZodiacPersonaPrefixes(role)[0]}共用写规则（三档方向、动作三件套、缺口三态、不写内部话、六块标题与顺序）：\n1. 六个小标题按此顺序：判断前提、因果链、证据与推导、数据缺口、本次变化、情景与后续关注。`
    const legacy = {
      ...seededAgent,
      instructions: legacyText,
      configuration: { ...seededAgent.configuration, seededVersion: 3, seededSignature: 'sig-v3', seededInstructionsHash: undefined as string | undefined }
    }
    const merged = mergeAgentStoreSeeds(createAgentStoreState({ agents: [legacy] }), seed)
    const adopted = merged.agents.find((entry) => entry.id === 'zodiac-snake')!
    expect(adopted.instructions).toContain('publish-write')
    expect(adopted.instructions).not.toContain('判断前提、因果链')

    // 同一份旧记录，但人改过一个字 → 不认领。
    const edited = {
      ...legacy,
      instructions: legacyText.replace('你是', '你是（改过）')
    }
    const kept = mergeAgentStoreSeeds(createAgentStoreState({ agents: [edited] }), seed)
    expect(kept.agents.find((entry) => entry.id === 'zodiac-snake')!.instructions).toBe(edited.instructions)
  })

  it('seals the table so a capability change without a version bump is red', () => {
    // 用户 2026-12-05：能力随版本升级，老安装要对齐。封条把「表内容」和「版本号」绑在一起：
    // 改了技能/工具/文案却没 bump → digest 对不上；只 bump 没改东西 → 上一版与这一版 digest 相同。
    expect(AGENT_ROLE_SEAL.version).toBe(AGENT_ROLE_SEED_VERSION)
    expect(AGENT_ROLE_SEAL.digest).toBe(agentRoleTableDigest())
    expect(AGENT_ROLE_SEAL.version).toBe(AGENT_ROLE_SEAL.previous.version + 1)
    expect(AGENT_ROLE_SEAL.previous.digest).not.toBe(AGENT_ROLE_SEAL.digest)
    // 每条 seed 都把自己的版本与摘要冻在记录里（启动对齐就看这两个字段）。
    for (const role of agentRoles) {
      const agent = buildZodiacAgentSeed(agentRoleOf(role.agentId), [], 'zh-CN').agents![0]!
      expect(agent.configuration?.seededVersion, role.agentId).toBe(AGENT_ROLE_SEED_VERSION)
      expect(agent.configuration?.seededSignature, role.agentId).toBe(agentRoleTableDigest())
    }
  })

  it('gives every bypass bot the read-tool sentence, so a tool-enabled bot never answers "拿不到" out of habit', () => {
    // 用户 2026-12-05 20:5x：十二个生肖建出来了，但问它们数据只会答「拿不到」——因为 instructions 里
    // 只有护栏句（「平台侧数值不是事实」），没有人告诉它「你可以用只读工具取数」。这段必须跟着技能一起发。
    for (const plan of buildRosterPlans({ sharedWriting: '共用写法段落' })) {
      if (!plan.id.startsWith('zodiac-')) continue
      expect(plan.instructions, plan.id).toContain('只读工具取数')
      expect(plan.instructions, plan.id).toContain('get_')
    }
  })

  it('mounts 丑牛\'s own macro analysis skill on its analysis entry, never the dragon\'s', () => {
    /* 用户 2026-12 定：丑牛的分析有自己的套路，后面会和辰龙的分开，不共用同一份 skill。
       这条钉四件事：①角色表（能力声明）挂的是自己那份；②产品 seed 交出去的也是它；
       ③SKILL.md 与辰龙那份不是同一个文件、也不指向辰龙；④旁路分析入口（preset 的 skillDirs）同样挂它。
       挂错（换成 macro-event-analysis-skill-v1）即红。 */
    const oxSkillId = 'ox-macro-event-analysis-skill-v1'
    const dragonSkillId = 'macro-event-analysis-skill-v1'
    const role = agentRoleOf('zodiac-ox')
    expect(role.skillIds).toContain(oxSkillId)
    expect(role.skillIds).not.toContain(dragonSkillId)

    const seed = createOxSeed([], { language: 'zh-CN' })
    const mounted = seed.agentSkills!.map((skill) => skill.skillId).sort()
    expect(mounted).toEqual(['calendar-broadcast-skill-v1', oxSkillId, 'plain-speech-skill-v1'].sort())
    expect(seed.agents![0]!.instructions).toContain('ox-macro-event-analysis')

    // 文本独立：不是复制粘贴的同一份，也不引用辰龙那份 skill 的 id。
    const oxText = readFileSync(join(SKILLS_DIR, 'ox-macro-event-analysis', 'SKILL.md'), 'utf8')
    const dragonText = readFileSync(join(SKILLS_DIR, 'macro-event-analysis', 'SKILL.md'), 'utf8')
    expect(oxText).not.toBe(dragonText)
    expect(oxText).not.toContain(dragonSkillId)
    expect(oxText).not.toContain('固定七步')

    // 旁路分析入口（DSH preset）也挂它：skillDirs 来自角色表，不能是另一只的。
    const preset = BYPASS_PRESETS.find((entry) => entry.id === 'zodiac-ox')!
    // 末位是共用说话规则（用户 2026-12-14：说人话一本、所有 AI 都读）；主技能仍排 `[0]`。
    expect(preset.skillDirs ?? [preset.skillDir]).toEqual(['calendar-broadcast', 'ox-macro-event-analysis', 'plain-speech'])
  })

  it('does not hard-code any zodiac agent in the registry source (it must come from the table)', () => {
    const source = readFileSync(join(import.meta.dirname, '..', '..', 'contracts', 'productAgents.ts'), 'utf8')
    expect(source).toContain('allAgentRoles.map')
    for (const role of agentRoles) expect(source, role.agentId).not.toContain(role.agentId)
  })
})

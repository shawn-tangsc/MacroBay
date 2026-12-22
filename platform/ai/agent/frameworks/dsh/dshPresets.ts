import { readGeneratedDshRoles } from './dshGeneratedRoles.ts'
import { CHIEF_DISPATCH_RULES, CHIEF_PERSONA } from '@platform/ai/agent/roles/chiefRole.ts'

/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 把观潮的四个分析角色 + 一个 `Chief` 编排角色内置成旁路里 DSH 的**智能体（preset）**。
 *
 * 机制（2026-12-04 从它的构建产物与文档核出来的，不是猜的）：
 *  - 智能体 = `@deepseek-ai/dsh-agent-preset` 的一行声明：`config = { id, name, description, order, plugins }`；
 *  - 人设是 `plugins` 里的 `@deepseek-ai/dsh-persona` 行，文字在 `config.prefix`；
 *  - 技能是 `plugins` 里的 `@deepseek-ai/dsh-skill-filesystem` 行，`config.customSkillDirs` 指向装了
 *    `SKILL.md` 的目录（它自带 standard preset 就是这么挂的）；
 *  - 声明的载体是**patch 层**：`- insert: [ … ]` 在顶层追加行。profile 覆盖层与 bundle 的 patch
 *    走的是同一个 `applyPatches`（`cordis-plugin-include`：insert 不带 id ⇒ `data.push(...insert)`），
 *    所以**写进 profile 的 cordis.patch.yml 是它支持的用法**，不需要用 plugin_manager 装包。
 *  - 新会话默认智能体 = `agent-preset-registry` 的 `config.default`（`selectedDefault` 是 volatile，
 *    不落盘，所以不写它）。
 *
 * 三条自我约束：
 *  - **幂等**：写入的是一段带标记的块，块在就不写（用户在块里改过的行也一字节不动）；
 *  - **不覆盖**：`agent-preset-registry` 那一行已经存在（用户改过默认）就不写默认；
 *  - **失败不静默**：写不进去返回具名原因，页面不为它起不来。
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export type DshPresetSpec = {
  id: string
  name: string
  description: string
  order: number
  /** `dsh-persona` 的 `config.prefix`。四个角色逐字取自仓里 `agents/agents/*.ts` 的中文 instructions。 */
  personaPrefix: string
  /** 相对 `skillsRoot` 的目录名；`Chief` 不挂技能。 */
  skillDir?: string
  /** 一个角色可以挂多本技能（2026-12-09：巳蛇挂 选题/写文章/审稿 三本）；缺省时只挂 `skillDir`。 */
  skillDirs?: readonly string[]
  /** 这一档允许用的只读工具（十二生肖来自 12 行表；手写四条不列，保持原样）。 */
  tools?: readonly string[]
  /** 角色身份色名（来自角色表生成物，用户 2026-12-11）；写进 DS Bot 时经 `dsBotColorOf` 换成它认识的颜色值。 */
  color?: string
  /**
   * 侧栏分组名（用户 2026-12-11：每个模块一个分组，主人与小弟同组）。
   * **只从角色表派生**（= 模块显示名，如「子鼠 · 市场状态」），不在这里手写第二份。
   */
  section?: string
  /** false = 不建常驻 bot（小弟）；缺省按 true。 */
  seedOnStartup?: boolean
  /** owner | deputy：只影响语义标记；**分组一律跟主人同一组**（用户 2026-12-11）。 */
  groupKind?: 'owner' | 'deputy'
  /** DSH 内置出网工具（裸名）。 */
  builtinTools?: readonly ('web_fetch' | 'web_search')[]
  /** 改名前的旧显示名（认领迁移用）。 */
  previousNames?: readonly string[]
}

/**
 * 手写的只剩 `chief` 一条（用户 2026-12-10：宏观事件分析师 / 舆情分析师 / 每日简报编辑
 * 三条内置角色没用了，**不再注册**——预置、花名册、已有 bot 一起撤）。
 *
 * 这三本的 skill 目录与相关代码都保留（技能在各自能力包 `skills/` 下）：用户说的是「角色不要了」，不是「技能删掉」。
 *
 * 十二生肖**不在这里手写第二份**：它们由构建期脚本从能力注册表 `capabilities/generated/capabilityRegistry`
 * （各能力包 `agents/roles.ts` 的角色行投影）渲染成 `build/dsh-roles.json`，下面把它接在手写这一条之后。
 */
/**
 * 语气只管对话，产出按各自的 skill（用户 2026-12-10 定）：
 * 人设影响措辞温度，不许改结构、顺序、判据。写进 instructions 一处，不写两套。
 */
export const PERSONA_SCOPE_RULE =
  '写手写文章时按自己博主的人设口气与口头禅来：脏话一两处到位、骂事与做错事那方，不骂读者、不人身攻击、不歧视，'
  + '不改结构、数字与判据；其余时候（对话、协调、素材、选题、审稿、记录）照各自 skill 与正常口吻，粗话不入。'
  + '干净利落：不绕弯、不铺垫、不啰嗦、不堆形容词。'

const HAND_WRITTEN_PRESETS: readonly DshPresetSpec[] = Object.freeze([
  {
    // 用户定（2026-12-04）：chief 就是「市场解读」这个角色本身，不是另立一个泛泛的主理人。
    // persona 由临时护栏 + `CHIEF_PERSONA` / `CHIEF_DISPATCH_RULES` 拼成；
    // 共用写法由调用方按 `renderAnalystSharedWritingBlock()` 的渲染结果注入，不在这里手抄。
    id: 'chief',
    name: '市场解读',
    description: '基于可追溯市场证据生成条件式分析。',
    order: 1,
    // 下面这段在代码里由 `chiefPersona()` 拼接：这里填 instructions 原文，
    // 共用写法由调用方注入（见 buildPresetBlock 的 sharedWritingBlock）。
    // 人设与调度口径分两段：人设只说「是谁 / 擅长 / 怎么说 / 忌」，段序与办事规则留在这里，不混进人设。
    personaPrefix: `${CHIEF_PERSONA}\n\n${CHIEF_DISPATCH_RULES}`,
    skillDir: 'market-analysis'
  },
])

/** 十二生肖：来自构建期渲染的那份角色表（由能力注册表的角色声明生成，不在平台手写第二份）。 */
const GENERATED_PRESETS: readonly DshPresetSpec[] = Object.freeze(
  readGeneratedDshRoles().map((role): DshPresetSpec => Object.freeze({
    id: role.id,
    name: role.name,
    description: role.description,
    order: role.order,
    personaPrefix: role.persona,
    // 分组名：写手/小弟取主人的模块名（生成物 `sectionName`），普通角色就是自己的 name。
    section: role.sectionName ?? role.name,
    ...(role.seedOnStartup === undefined ? {} : { seedOnStartup: role.seedOnStartup }),
    ...(role.groupKind === undefined ? {} : { groupKind: role.groupKind }),
    ...(role.builtinTools === undefined ? {} : { builtinTools: role.builtinTools }),
    ...(role.previousNames === undefined ? {} : { previousNames: role.previousNames }),
    skillDir: role.skillDir,
    skillDirs: role.skillDirs,
    tools: role.tools,
    ...(role.color === undefined ? {} : { color: role.color })
  }))
)

/** 预置全集：手写四条（含 chief，用户要求保留）＋ 十二生肖（生成）。 */
export const DSH_PRESETS: readonly DshPresetSpec[] = Object.freeze([
  ...HAND_WRITTEN_PRESETS,
  ...GENERATED_PRESETS
])

/**
 * 事实护栏（2026-12-10 改）：原来的「当前没有接入观潮平台的数据」是**过期的**——
 * 十二生肖与祖师爷都有只读工具，这句在教模型答「拿不到」，与新语气并存就是自相矛盾
 * （用户 12-10 在群里当面指出整屏都是「拿不到」）。
 * 现在只说事实：读到什么以工具返回为准，读不到才叫读不到，不许编、不许拿近似值顶替。
 */
export const DSH_DATA_GUARD =
  '平台的数据与来源状态以只读工具返回为准：读到什么就说什么，读不到就说读不到并说明原因，不许编，也不用近似值顶替。'

/** chief 的 persona = 护栏 + 市场解读 instructions 原文 + 共用写法（注入）。 */
export function chiefPersona(input: { instructions: string; sharedWritingBlock: string }): string {
  return [DSH_DATA_GUARD, input.instructions, input.sharedWritingBlock].filter((part) => part.length > 0).join('\n\n')
}

/**
 * 给频道触发的 bot 用的**只读** preset（架构师安全红线的落地）：
 * 只挂 `dsh-tool-fs` 且关掉 write/edit；**不挂 persona**——ds-bot 的规则是
 * 「preset 的 prompt 装配里有 bot-identity 才 fits」，带 persona 的 preset 会被它拒绝
 * （`roster.js:215-231`）。不挂 bash / 终端 / pwsh，频道入口拿不到执行与写盘。
 *
 * 频道 bot 只要 `agentPreset === 'channel-restricted'`，安全闸才放行（见 dshDsBotChat）。
 */
export const CHANNEL_RESTRICTED_PRESET_ID = 'channel-restricted'

/** 生成「只读工具」那一段插件行（没有 persona 行）。 */
function restrictedToolLines(): string[] {
  return [
    '          - id: tool-fs',
    "            name: '@deepseek-ai/dsh-tool-fs'",
    '            config:',
    '              read: true',
    '              readImage: false',
    '              write: false',
    '              edit: false'
  ]
}

/** 这段块的起止标记：块在就不写（幂等），用户在块里的改动一字节不动。 */
export const PRESET_BLOCK_BEGIN = '# ── 观潮内置智能体（由观潮写入；改产品里的角色定义，不要手改这一段）──'
export const PRESET_BLOCK_END = '# ── 观潮内置智能体结束 ──'

const yamlString = (value: string): string => JSON.stringify(value)

export function buildPresetBlock(input: {
  skillsRoot?: string | undefined
  /** 跨能力共享技能根；同一目录名先在产品根找，找不到再落到这里。 */
  sharedSkillsRoot?: string | undefined
  /** 能力包技能根（每包一个，按 packId 字典序；架构师 2026-12-18 契约）。 */
  capabilitySkillsRoots?: readonly string[] | undefined
  /** `renderAnalystSharedWritingBlock()` 的渲染结果——**注入，不手抄**；这一份是唯一来源。 */
  sharedWritingBlock: string
}): string {
  const lines: string[] = [PRESET_BLOCK_BEGIN, '- insert:']
  for (const preset of DSH_PRESETS) {
    lines.push(`    - id: preset-${preset.id}`)
    lines.push(`      name: '@deepseek-ai/dsh-agent-preset'`)
    lines.push('      config:')
    lines.push(`        id: ${preset.id}`)
    lines.push(`        name: ${yamlString(preset.name)}`)
    lines.push(`        description: ${yamlString(preset.description)}`)
    lines.push(`        order: ${preset.order}`)
    lines.push('        plugins:')
    lines.push('          - id: persona')
    lines.push(`            name: '@deepseek-ai/dsh-persona'`)
    lines.push('            config:')
    const prefix =
      preset.id === 'chief'
        ? chiefPersona({ instructions: preset.personaPrefix, sharedWritingBlock: input.sharedWritingBlock })
        : preset.personaPrefix
    lines.push(`              prefix: ${yamlString(prefix)}`)
    lines.push('              complete: true')
    lines.push('              includeRuntimeContext: false')
    const skillDirs = preset.skillDirs ?? (preset.skillDir === undefined ? [] : [preset.skillDir])
    if (skillDirs.length > 0 && input.skillsRoot !== undefined) {
      lines.push('          - id: skill-filesystem')
      lines.push(`            name: '@deepseek-ai/dsh-skill-filesystem'`)
      lines.push('            config:')
      lines.push('              customSkillDirs:')
      for (const dir of skillDirs) {
        const productPath = join(input.skillsRoot, dir)
        /** 候选根（架构师 2026-12-18）：产品根 → 各能力包根 → 共享根；第一个真有这个目录的胜出。 */
        const candidates = [productPath]
        for (const capabilityRoot of input.capabilitySkillsRoots ?? []) candidates.push(join(capabilityRoot, dir))
        if (input.sharedSkillsRoot !== undefined) candidates.push(join(input.sharedSkillsRoot, dir))
        const resolved = candidates.find((candidate) => existsSync(candidate)) ?? productPath
        lines.push(`                - ${yamlString(resolved)}`)
      }
    }
  }

  // 频道用的只读 preset：**不写 persona**（写了会被 ds-bot 判 fits=false），不挂 bash/终端/写盘。
  lines.push('    - id: preset-channel-restricted')
  lines.push("      name: '@deepseek-ai/dsh-agent-preset'")
  lines.push('      config:')
  lines.push(`        id: ${CHANNEL_RESTRICTED_PRESET_ID}`)
  lines.push('        name: "频道只读"')
  lines.push('        description: "频道触发的受限智能体：只读文件，不执行、不写盘。"')
  lines.push('        order: 90')
  lines.push('        plugins:')
  lines.push(...restrictedToolLines())

  // 压缩阈值（2026-12-12 用户定：默认 0.8 太靠后，631KB 在压之前把请求体撑坏）。
  // 挂在 profile 级：dsh-base 在同一个 profile 里挂 compaction-basic，所有会话共享这份配置。
  lines.push('- id: compaction-basic')
  lines.push('  config:')
  lines.push('    thresholdRatio: 0.5')
  lines.push('    headroomTokens: 65536')
  lines.push('    compactionRetries: 1')
  lines.push('    maxTokens: 131072')
  lines.push(PRESET_BLOCK_END)
  return `${lines.join('\n')}\n`
}

export type PresetWriteResult = 'written' | 'rewritten' | 'already' | `skipped: ${string}` | `failed: ${string}`

/**
 * 把预置写进它的 profile 覆盖层。**只追加、只在我们自己的标记块里动**。
 *
 * @param skillsRoot 观潮 skills 目录（开发期由生成物给出，打包后由 resourcesPath 给出）。不存在就不挂技能行：
 *   宁可角色没有技能，也不要写一条指向不存在目录的 row（那会让它在启动时报错）。
 */
/** 第一次改写前留一份原文件（只留一份 .bak-original；已有就不覆盖）。 */
function backupProfileOnce(file: string): void {
  const backup = `${file}.bak-original`
  if (existsSync(file) && !existsSync(backup)) copyFileSync(file, backup)
}

export function ensureAgentPresets(input: {
  dshHome: string
  /** 共用写法（唯一来源在 products 的 analystSharedWriting.ts，由调用方渲染后传入）。 */
  sharedWritingBlock: string
  skillsRoot?: string | undefined
  sharedSkillsRoot?: string | undefined
  /** 能力包技能根（每包一个，按 packId 字典序）。 */
  capabilitySkillsRoots?: readonly string[] | undefined
  profile?: string
}): PresetWriteResult {
  // 拿不到共用写法就不写：宁可花名册空着，也不写一个「少了共用写法」的 chief（那会两边口径悄悄不一致）。
  if (input.sharedWritingBlock.trim().length === 0) return 'skipped: shared-writing-missing'
  const profile = input.profile ?? 'web'
  const file = join(input.dshHome, 'profiles', profile, 'cordis.patch.yml')

  let existing = ''
  try {
    if (existsSync(file)) existing = readFileSync(file, 'utf8')
  } catch (error) {
    return `failed: read ${error instanceof Error ? error.message : String(error)}`
  }

  // 技能目录不存在的就整块不挂技能（下面每个 role 会各自判断），这里只决定传不传。
  const skillsRoot = input.skillsRoot !== undefined && existsSync(input.skillsRoot) ? input.skillsRoot : undefined
  const sharedSkillsRoot = input.sharedSkillsRoot !== undefined && existsSync(input.sharedSkillsRoot)
    ? input.sharedSkillsRoot
    : undefined
  const capabilitySkillsRoots = (input.capabilitySkillsRoots ?? []).filter((root) => existsSync(root))
  const block = buildPresetBlock({
    sharedWritingBlock: input.sharedWritingBlock,
    ...(skillsRoot === undefined ? {} : { skillsRoot }),
    ...(sharedSkillsRoot === undefined ? {} : { sharedSkillsRoot }),
    ...(capabilitySkillsRoots.length === 0 ? {} : { capabilitySkillsRoots })
  })

  /**
   * 已经写过：**按标记块原地替换**，不是「有就跳过」。
   *
   * 原来这里 `return 'already'`，后果是角色人设与技能目录**永远停在第一次写入的那版**：
   * 改了 `BYPASS_PRESETS`（换人设、加技能目录）重启也不会生效——2026-12-09 巳蛇在频道里
   * 一直写报告体就是这个原因。块由观潮写、注释里也写明不要手改，所以整块换是它的契约；
   * 块外用户自己的条目一个字节都不动。
   */
  if (existing.includes(PRESET_BLOCK_BEGIN)) {
    const beginAt = existing.indexOf(PRESET_BLOCK_BEGIN)
    const endAt = existing.indexOf(PRESET_BLOCK_END)
    if (endAt < beginAt) return 'failed: block-markers-malformed'
    const next = `${existing.slice(0, beginAt)}${block}${existing.slice(endAt + PRESET_BLOCK_END.length).replace(/^\n+/u, '')}`
    if (next === existing) return 'already'
    try {
      backupProfileOnce(file)
      writeFileSync(file, next, 'utf8')
    } catch (error) {
      return `failed: write ${error instanceof Error ? error.message : String(error)}`
    }
    return readFileSync(file, 'utf8').includes(PRESET_BLOCK_BEGIN) ? 'rewritten' : 'failed: read-back missing'
  }

  // 默认智能体：只在它还没有这一行时写（用户改过默认就一个字节不动）。
  const hasRegistryRow = /^-\s*id:\s*agent-preset-registry\s*$/m.test(existing)
  const defaultRow = hasRegistryRow
    ? ''
    : [
        '# 默认智能体：新会话没有别的选择时用它（`selectedDefault` 是 volatile，不落盘，所以改这一行）',
        '- id: agent-preset-registry',
        '  config:',
        '    default: chief',
        ''
      ].join('\n')

  const base = existing.trim().length === 0 || existing.trim() === '[]' ? '' : `${existing.trimEnd()}\n`
  try {
    mkdirSync(join(input.dshHome, 'profiles', profile), { recursive: true })
    writeFileSync(file, `${base}${defaultRow}${block}`, 'utf8')
  } catch (error) {
    return `failed: write ${error instanceof Error ? error.message : String(error)}`
  }

  // 读回校验：块真的在里面才算写成。
  try {
    const readBack = readFileSync(file, 'utf8')
    return readBack.includes(PRESET_BLOCK_BEGIN) ? 'written' : 'failed: read-back missing'
  } catch (error) {
    return `failed: read-back ${error instanceof Error ? error.message : String(error)}`
  }
}

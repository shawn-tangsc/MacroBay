import { readGeneratedBypassRoles } from './bypassEmbedGeneratedRoles'

/**
 * Owner: platform/desktop/main/bypassEmbed。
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

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export type BypassPresetSpec = {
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
}

/**
 * 手写的四条（用户 2026-12-05 要求保留，一个字段都不动）。
 *
 * 十二生肖**不在这里手写第二份**：它们由构建期脚本从产品的 `contracts/agentRoles.ts` 渲染成
 * `build/bypass-embed-roles.json`，下面把它接在手写这四条之后。
 */
const HAND_WRITTEN_PRESETS: readonly BypassPresetSpec[] = Object.freeze([
  {
    // 用户定（2026-12-04）：chief 就是「市场解读」这个角色本身，不是另立一个泛泛的主理人。
    // persona 由三段拼成：临时护栏（最前） + 仓里 cryptoMarketAnalyst 的 instructions 原文
    // + `renderAnalystSharedWritingBlock()` 的渲染结果（**注入，不手抄**；抄一份就会两边悄悄不一致）。
    id: 'chief',
    name: '市场解读',
    description: '基于可追溯市场证据生成条件式分析。',
    order: 1,
    // 下面这段在代码里由 `chiefPersona()` 拼接：这里填 instructions 原文，
    // 共用写法由调用方注入（见 buildPresetBlock 的 sharedWritingBlock）。
    personaPrefix:
      '你是观潮团队的主 agent（主理人），负责调度与协调整支团队。'
      + '收到问题时先拆开：判断哪些要交给专业角色（市场解读、宏观事件、舆情、每日简报），哪些你自己就能答。'
      + '要派活就用 delegate_work 指名到具体角色，一次只派该派的，不广撒网。'
      + '派出去的结果收回来之后，汇总成一份交给用户：不要原样转发，也不要把同一件事说两遍。'
      + '你仍然是默认入口：用户直接问行情或让你解释某个数，你自己答，不必每次先派活。'
      + '拿不到数据时按缺口三态说清楚（确实没有 / 拿不到并给原因 / 还没公布），不编，也不拿近似值顶替。',
    skillDir: 'market-analysis'
  },
  {
    id: 'macro-event-analyst',
    name: '宏观事件分析师',
    description: '按一场发布的实际值、预期与前值，给出条件式方向与参考动作。',
    order: 2,
    personaPrefix: '你是宏观事件分析师，只依据可追溯证据；写法与判断按 `macro-event-analysis` 这份 skill 执行。',
    skillDir: 'macro-event-analysis'
  },
  {
    id: 'news-sentiment-analyst',
    name: '舆情分析师',
    description: '按一条已发布情报的强度与标的，给出条件式方向与参考动作。',
    order: 3,
    personaPrefix: '你是舆情分析师，只依据可追溯证据；写法与判断按 `news-sentiment-analysis` 这份 skill 执行。',
    skillDir: 'news-sentiment-analysis'
  },
  {
    id: 'daily-brief-editor',
    name: '每日简报编辑',
    description: '以数字货币交易分析师视角决定日报候选可见性，写事件优先的导语与 why。',
    order: 4,
    personaPrefix:
      '你是每日简报主编兼数字货币交易分析师。事实、数字和已发布结论不可变。对候选宏观事件和舆情逐条判断是否展示；只给值得展示的内容写 why。导语围绕当天最重要的事件或矛盾，使用事件冲击、预期差、矛盾张力、资金/价格结构、日程前瞻、单点异常或证伪/反问中的一种。缺少高影响事件结论时，按 Skill 用 WebSearch/WebFetch 受控补查，结果必须带来源、时间和本期 cutoff（事实包 edition.windowEnd）；不得覆盖本地官方 actual，搜不到就写“结论未收录”。不给买卖建议、目标价或必涨必跌。最终没有合格输出就明确失败，不把事实层快照当日报。',
    skillDir: 'daily-brief-editor'
  }
])

/** 十二生肖：来自构建期渲染的那份角色表（与产品那张表同一来源，不在平台手写第二份）。 */
const GENERATED_PRESETS: readonly BypassPresetSpec[] = Object.freeze(
  readGeneratedBypassRoles().map((role): BypassPresetSpec => Object.freeze({
    id: role.id,
    name: role.name,
    description: role.description,
    order: role.order,
    personaPrefix: role.persona,
    skillDir: role.skillDir,
    skillDirs: role.skillDirs,
    tools: role.tools
  }))
)

/** 预置全集：手写四条（含 chief，用户要求保留）＋ 十二生肖（生成）。 */
export const BYPASS_PRESETS: readonly BypassPresetSpec[] = Object.freeze([
  ...HAND_WRITTEN_PRESETS,
  ...GENERATED_PRESETS
])

/**
 * 临时护栏（用户 2026-12-04 定，**接上观潮数据后删**）：
 * 这一版智能体看不见观潮的数据层，所以必须先把「什么是事实」说死，否则它会答得很像、但不是我们的事实。
 */
export const BYPASS_DATA_GUARD =
  '当前没有接入观潮平台的数据：平台侧的任何数值、来源状态都不是事实；拿不到就写拿不到，不许编。'

/** chief 的 persona = 护栏 + 市场解读 instructions 原文 + 共用写法（注入）。 */
export function chiefPersona(input: { instructions: string; sharedWritingBlock: string }): string {
  return [BYPASS_DATA_GUARD, input.instructions, input.sharedWritingBlock].filter((part) => part.length > 0).join('\n\n')
}

/**
 * 给频道触发的 bot 用的**只读** preset（架构师安全红线的落地）：
 * 只挂 `dsh-tool-fs` 且关掉 write/edit；**不挂 persona**——ds-bot 的规则是
 * 「preset 的 prompt 装配里有 bot-identity 才 fits」，带 persona 的 preset 会被它拒绝
 * （`roster.js:215-231`）。不挂 bash / 终端 / pwsh，频道入口拿不到执行与写盘。
 *
 * 频道 bot 只要 `agentPreset === 'channel-restricted'`，安全闸才放行（见 bypassEmbedDsBotChat）。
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
  /** `renderAnalystSharedWritingBlock()` 的渲染结果——**注入，不手抄**；这一份是唯一来源。 */
  sharedWritingBlock: string
}): string {
  const lines: string[] = [PRESET_BLOCK_BEGIN, '- insert:']
  for (const preset of BYPASS_PRESETS) {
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
      for (const dir of skillDirs) lines.push(`                - ${yamlString(join(input.skillsRoot, dir))}`)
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
export function ensureAgentPresets(input: {
  dshHome: string
  /** 共用写法（唯一来源在 products 的 analystSharedWriting.ts，由调用方渲染后传入）。 */
  sharedWritingBlock: string
  skillsRoot?: string | undefined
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
  const block = buildPresetBlock({ sharedWritingBlock: input.sharedWritingBlock, ...(skillsRoot === undefined ? {} : { skillsRoot }) })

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

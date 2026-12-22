/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 用 **ds-bot 自己的创建路径**把角色建回来（`create-bot` → 它内部 `createSession` → 用真会话 id 当 bot id）。
 *
 * 为什么必须走它的路由：ds-bot 里 **bot id 就是它的 DSH 会话 id**。我们曾经直接往 `state.json` 写
 * `session-<hex>` 伪造身份，结果界面看得见、点开永远是「这个会话暂时还打不开」——没有对应会话。
 *
 * ## 调用形态（2026-12-05 实测通过）
 *
 * ```
 * 鉴权  GET <url 带 ?token=…>（303 + Set-Cookie）→ 之后带这个 cookie
 * 调用  POST <base>/api/bot   {"endpoint":"create-bot","payload":{ name,role,color,avatar,model,instructions }}
 * 返回  {"ok":true,"value":{"id":"session-…"}}
 * 落盘  该 id 必须在 <DSH_HOME>/sessions/<workspace>/<id>/ 存在，才算成功
 * ```
 *
 * `agentPreset` **不能用**：它自己的理由是「Bot 要自带 prompt，preset 会把它替换掉」——所以人设写进
 * `instructions`，文本来自我们已有的唯一来源（角色 instructions + 共用写法 + 护栏），不手抄第二份。
 *
 * ## 三条自我约束
 *
 * 1. **一条一条建**：成功一条再下一条；任何一步失败立刻停手（不在错误状态上连发三次）。
 * 2. **幂等**：按名字比对，已有的角色一条请求都不发。
 * 3. **失败具名且不含令牌**：路由不通 / 鉴权不过 / 建会话报错 / 建完没有会话目录，四类分开。
 *
 * ## 分工与拆分线（2026-12-05 第三次撞 500 行门禁后定）
 *
 * ```
 * 本文件    计划与编排：名单、payload、单飞、结果类型（约 210 行）
 * RosterRun 执行：握手取票据 → create-bot → 补头像 → Chief 的四件（约 360 行）
 * Avatars   素材与「要不要写」的判断
 * State     映射与存档读写
 * ```
 * **下一个「每轮要做的动作」加到 `RosterRun.runRosterOnce` 里**；那个文件到 **400 行** 就该按职责再拆。
 * 拆分不许靠压注释换行数——注释是给下一个人看的。
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  AVATAR_DATA_URL_LIMIT,
  decideAvatarUpgrade,
  readRosterAvatarImage,
  type AvatarUpgradeDecision
} from './dshDsBotAvatars.ts'
import {
  readBotNames,
  readRosterMap,
  rosterMapPath,
  sessionDirBytes,
  sessionDirExists,
  writeRosterMap,
  type RosterMap
} from './dshDsBotState.ts'

export { AVATAR_DATA_URL_LIMIT, decideAvatarUpgrade, readRosterAvatarImage, type AvatarUpgradeDecision }
export { readBotNames, readRosterMap, rosterMapPath, sessionDirBytes, sessionDirExists, writeRosterMap, type RosterMap }

import { runRosterOnce } from './dshDsBotRosterRun.ts'

import { DSH_DATA_GUARD, DSH_PRESETS, PERSONA_SCOPE_RULE } from './dshPresets.ts'
import { dsBotColorOf } from './dshRosterColors.ts'
import { CHIEF_DISPATCH_RULES, CHIEF_PERSONA } from '@platform/ai/agent/roles/chiefRole.ts'
import { buildDataCommonSense, buildDataHandbook } from './dshDataHandbook.ts'
import type { ChannelBotSpec } from './dshDsBotChannelBot.ts'
import { DSH_MCP_SERVER_NAME } from './dshMcp.ts'
import { DSH_DS_BOT_MODEL } from './dshDsBot.ts'

/**
 * 名单 = 手写的三条（用户 2026-12-05 要求保留）＋ 十二生肖（跟着 `BYPASS_PRESETS` 里的生成部分走，
 * 不在平台另写一份名单）。用户 2026-12-05：重启后「AI（直连）」里应能看到 12 个生肖角色 + 原来那几条。
 */
export const HAND_WRITTEN_ROSTER_IDS: readonly string[] = [
  // 用户 2026-12-10：宏观事件分析师 / 舆情分析师 / 每日简报编辑三条内置角色没用了，
  // 不再注册。退役的角色写进 `RETIRED_ROSTER_ROLES`（下一个文件），由启动期一次性删掉它们的 bot。
]

/** 十二个生肖全部启用（用户 2026-12-05 追问「怎么只有三个」）；名单由预置派生，不再手写、不在这里筛。 */
export const ENABLED_ZODIAC_IDS: readonly string[] = DSH_PRESETS
  .filter((preset) => preset.id.startsWith('zodiac-') && preset.groupKind !== 'deputy')
  .map((preset) => preset.id)

/**
 * 四个专职写手（用户 2026-12-11：一帖一群的群成员必须是 bot，写法档位拉不进群）。
 *
 * 它们**不是生肖**（不进十二格），所以不能靠 `zodiac-` 前缀筛进来；前缀是唯一判据，
 * 写手 id 一律 `publish-writer-`，梳理素材的苍鳞是 `publish-material-`（2026-12-13）——
 * 名单仍由预置派生，不在这里手写第二份。
 */
export const ENABLED_WRITER_IDS: readonly string[] = DSH_PRESETS
  .map((preset) => preset.id)
  .filter((id) => id.startsWith('publish-writer-') || id.startsWith('publish-material-'))

/**
 * 小弟 id：`ox-division-*`（丑牛）与 `zodiac-monkey-*`（申猴）。
 * 用户 2026-12-11：小弟要能在侧栏看见 → 常驻，进名单、随启动建。
 * 名单仍由预置派生，不在这里手写第二份。
 */
export const ENABLED_DEPUTY_IDS: readonly string[] = DSH_PRESETS
  .map((preset) => preset.id)
  .filter((id) => id.startsWith('ox-division-') || id.startsWith('zodiac-monkey-'))

export const ENABLED_ROSTER_IDS: readonly string[] = [
  ...HAND_WRITTEN_ROSTER_IDS,
  ...ENABLED_ZODIAC_IDS,
  ...ENABLED_WRITER_IDS,
  ...ENABLED_DEPUTY_IDS
]

/** 建 bot 需要的全部字段（payload 形状照它的 create-bot）。 */
export type DsBotRosterPlan = {
  /** 角色 id（对应我们预置的 preset id），用于日志与清单。 */
  id: string
  name: string
  role: string
  /** 写进 DS Bot `create-bot` 的可接受颜色值（DS Bot 调色板名，或身份色的 `#rrggbb`）。 */
  color: string
  shape: string
  /** 有图片头像时用它（data URL）；没有就退回 shape。 */
  avatarImage?: string
  model: string
  instructions: string
  /** 侧栏分组名；不传就不动它。 */
  section?: string
  /** 这个角色要挂的技能目录（来自角色表生成物，目录名就是共享能力名）；不挂就不写。 */
  skillDirs?: readonly string[]
  /** 改名前的旧显示名：认领时先按这些名字找，找到就改名（不改 id），找不到才新建。 */
  previousNames?: readonly string[]
}

/**
 * 人设文本 = 护栏 + 角色 instructions + **取数工具说明** + 共用写法。四段都来自已有的唯一来源：
 * `BYPASS_DATA_GUARD`、`BYPASS_PRESETS[].personaPrefix`、`BYPASS_PRESETS[].tools`、构建期注入的共用写法。
 *
 * 工具那一段是 2026-12-05 加的：护栏句说的是「界面上显示的数值不是事实」，而它可以**自己用只读工具
 * 取数**——不把这条说清楚，模型会对着工具也会答「拿不到」（真机就是这么答的）。
 * 工具清单来自产品 12 行表的 `toolIds`，MCP 那一侧只映射 `readOnly === true`，写工具根本不会出现。
 */
/**
 * 每个角色的「署名规则」（用户 2026-12-09 定，写进文本、不靠模型临场发挥）：
 * **本职产出由产出者自己直接发回读者；其它问题（进度、查数、跨角色汇总）交回祖师爷统一回。**
 *
 * 本职描述从角色表派生（`description` 就是它在表里的定位），不在这里手抄第二份名单。
 * 最后一句是诚实兜底：发回通道还没上线时，不许谎称已发。
 */
export function roleDivisionRule(input: { description: string }): string {
  return `你的本职是「${input.description}」这类产出：这类成果写完由你自己直接发回读者；`
    + '其它问题——问进度、查某个数字、要跨角色汇总——一律交回祖师爷，由它统一回复。'
    + '被频道侧派活时，你的答复回到交办者（祖师爷）那里，**不会直接到读者的手机**；'
    + '所以不许对读者说「我会直接发给你」。'
    + '若你此刻没有发回读者的通道，就交回祖师爷，**不要谎称已发**。'
}

/**
 * 群任务里的接力规矩（用户 2026-12-13：行为规矩进 instructions，不进公告）。
 *
 * 2026-12-13 真机：三只各答一句「我打算怎么干」就完事，谁也没交东西——因为它们的
 * instructions 里只有「本职产出」，没有「在群里怎么接力、交什么才算交」。
 */
export const GROUP_RELAY_RULE = '在群任务里接力：①收到先回一句「收到 + 我这一棒交什么」；'
  + '②**交的是东西，不是计划**——直接把这一棒的成品/数据/结论写出来，别只说自己打算怎么做；'
  + '③做完在群里 @ 下一位（写完整显示名），一句话说明交了什么东西、请它接哪一棒。'

export function buildRosterInstructions(input: {
  persona: string
  sharedWriting: string
  tools?: readonly string[]
  /** DSH 内置出网工具（裸名）：取证/取数那两档要出网时写一句说明。 */
  builtinTools?: readonly ('web_fetch' | 'web_search')[]
  /** 署名规则：并进 persona 段，不新开段。 */
  division?: string
  /** 「数据常识」整段（通用段 + 这只自己那段）；生成物读不到时是空串，不注入空壳。 */
  dataCommonSense?: string
}): string {
  const tools = input.tools ?? []
  // 名字要写成模型**真能点到的那个**：MCP 客户端把工具挂在 `mcp__<server>__<tool>` 下，
  // 只写业务 id（`get_daily_pulse`）模型得自己猜前缀——2026-12-05 真机就是「有工具也不用」。
  const qualified = (tool: string) => `mcp__${DSH_MCP_SERVER_NAME}__${tool}`
  const builtin = input.builtinTools ?? []
  const builtinParagraph = builtin.length === 0
    ? ''
    : `你也可以用这些内置工具出网取证：${builtin.map((name: string) => `\`${name}\``).join('、')}；只取原句与出处，取不到就写拿不到的原因，不许编。`
  const toolParagraph = tools.length === 0
    ? ''
    : [
      `你可以用这些只读工具取数（数据只从这里来，名字带 \`mcp__${DSH_MCP_SERVER_NAME}__\` 前缀）：${tools.map((tool) => `\`${qualified(tool)}\``).join('、')}。`,
      '护栏那句话限制的是「界面上显示的数值」；**你自己用工具读到的读数就是这次的事实**，引用时带时点。',
      '工具报错或某一项读不到，就写「拿不到」并说清是哪一项、换哪个工具也不行；不许编，也不许拿旧值顶。'
    ].join('\n')
  // 生肖人设里**不写**派活工具的禁令与用法（用户 2026-12-10：以后任何角色都可能派活，
  // 「辰龙发现宏观好、申猴发现新闻好都可以 ask_bot」）。等真要用时再给那几只写，不提前铺。
  return [DSH_DATA_GUARD, `${input.persona}${input.division ?? ''}`, GROUP_RELAY_RULE, toolParagraph, builtinParagraph, input.dataCommonSense ?? '', input.sharedWriting]
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join('\n\n')
}

/** 按清单构造 payload；id 不在 `BYPASS_PRESETS` 里就跳过（不凭空造角色）。 */
export function buildRosterPlans(input: {
  sharedWriting: string
  ids?: readonly string[]
}): DsBotRosterPlan[] {
  const ids = input.ids ?? ENABLED_ROSTER_IDS
  const plans: DsBotRosterPlan[] = []
  for (const id of ids) {
    const preset = DSH_PRESETS.find((candidate) => candidate.id === id)
    if (preset === undefined) continue
    // 小弟（seedOnStartup: false）不建常驻 bot：派单时按 id 现建现用（用户 2026-12-11）。
    if (preset.seedOnStartup === false) continue
    plans.push({
      id,
      name: preset.name,
      role: preset.description,
      // 颜色来自角色表生成物（用户 2026-12-11）；经 dsBotColorOf 换成 DS Bot 认识的名字或 hex。
      color: dsBotColorOf(preset.color),
      shape: 'kitty',
      ...((image) => (image === undefined ? {} : { avatarImage: image }))(readRosterAvatarImage(id)),
      model: DSH_DS_BOT_MODEL,
      ...(preset.section === undefined ? {} : { section: preset.section }),
      ...(preset.previousNames === undefined ? {} : { previousNames: preset.previousNames }),
      // 技能挂载走共享能力（2026-12-12 真机：花名册 Bot 不用 preset，技能文件从没进过它的会话）。
      // 目录名就是共享能力名；缺省时等价于 [skillDir]。
      ...((dirs) => (dirs.length === 0 ? {} : { skillDirs: dirs }))(
        preset.skillDirs ?? (preset.skillDir === undefined ? [] : [preset.skillDir])
      ),
      instructions: buildRosterInstructions({
        persona: preset.personaPrefix,
        sharedWriting: input.sharedWriting,
        division: roleDivisionRule({ description: preset.description }),
        ...(preset.tools === undefined ? {} : { tools: preset.tools }),
        ...(preset.builtinTools === undefined ? {} : { builtinTools: preset.builtinTools }),
        // 数据常识从能力目录的生成物派生（不在这里手抄清单）；这只自己那段只列它 tools 里的能力。
        // 生肖/写手/小弟这一档用 generic：不写派活工具名（用户 2026-12-10 的守卫）。
        dataCommonSense: buildDataCommonSense(preset.tools ?? [], { delegation: 'generic' })
      })
    })
  }
  return plans
}

/**
 * 频道专用的「祖师爷」：同一个产品里的另一个角色，**不是**小道童的分身。
 * 频道由它应答；工作目录隔离到空目录（不动用户的代码仓）。
 */
export { CHANNEL_BOT_NAME, CHIEF_NAME, CHIEF_NAME_EN, CHIEF_WINDOW_TITLE, CHIEF_WINDOW_TITLE_EN } from '@platform/ai/agent/roles/platformRoleNames.ts'
export const CHANNEL_BOT_WORK_DIR_SEGMENT = 'channel-workspace'
export const CHANNEL_BOT_PRESET_ID = 'channel-bot'

/** 由 ds-bot 自建的是主 Bot（小道童一卦），我们只补人设；不许直写 state.json。 */
export const CHIEF_PRESET_ID = 'chief'

/**
 * 派活模板（用户 2026-12-09 定，§G）：**派活方不许转述目标自己的写作规则**，让目标按自己的 skill 发挥。
 * 只给三样：素材 / 意图 / 交付物硬约束。分析类只写一句「按对方 skill 写，不要转述渲染契约」。
 *
 * 六个小标题与「动作三件套」是**分析契约**的版式，只属于 `analystSharedWriting`（分析角色自己的契约），
 * 不在派活模板里出现——混用那一次，对方会把报告版式当成任务要求，写出来就是一份报告。
 */
export function buildDelegationRule(): string {
  return [
    '派活先分类型，两类模板不许混用：',
    '分析类：只写要判的那一件事，并说明「按你自己的 skill 写，不要照抄或转述任何渲染契约」。',
    '成稿类：素材由平台拼好原样带上，不改写；要答的问题必须是一句以读者为主语的问句——',
    '写不出来就先问用户「这条你想问什么」，或直接用「这条对持币的人意味着什么」。不许空着派出去。',
    '最多再加两句：手机端要用纯文本；素材里只有 N 处数字，帖子不许出现素材以外的数字。'
  ].join('')
}

export function buildChiefInstructions(_input: { sharedWriting: string }): string {
  const preset = DSH_PRESETS.find((candidate) => candidate.id === CHIEF_PRESET_ID)
  if (preset === undefined) return ''
  // **不带分析渲染契约**（用户 2026-12-09：「同样的，还有其他人也是」）：
  // 它只解释已有读数与结论，派活也只给素材/意图/交付物约束。
  return [
    DSH_DATA_GUARD,
    CHIEF_PERSONA,
    PERSONA_SCOPE_RULE,
    CHIEF_DISPATCH_RULES,
    buildDelegationRule(),
    // 小道童没有挂在角色表上的工具清单（它拿全量只读），所以只注入通用段 + 名册用法那一句。
    buildDataHandbook({ delegation: 'named' }),
    ...(preset.tools === undefined ? [] : [])
  ]
    .filter((part) => part.trim().length > 0)
    .join('\n\n')
}

/** 记一条头像结论（写、跳过、无动作都要有）：日志 + 结果数组，两边都留。 */
export type RosterFailureKind =
  | 'route-unreachable'
  | 'auth-rejected'
  | 'create-failed'
  | 'session-missing'
  | 'avatar-too-large'
  /** 频道 bot 的工作目录建不出来（ds-bot 对不存在的目录直接抛错，create-bot 必被拒）。 */
  | 'workdir-create-failed'
  /** 写共享技能能力被拒（2026-12-12 技能挂载）。 */
  | 'capability-save-refused'
  /** 把技能挂到 Bot 上被拒（2026-12-12 技能挂载）。 */
  | 'capability-attach-refused'

/**
 * 我们早期错误写进 Bot 的 agentPreset（ds-bot 不许 Bot 用 preset，设置页会报「这个预设无法启动」）。
 * 只在值仍等于它时才清掉——用户自己选过的 preset 不能动。
 */
export const LEGACY_AGENT_PRESET = 'chief'

export type RosterOutcome = {
  created: Array<{ id: string; botId: string }>
  skipped: string[]
  /** 致命失败（鉴权/路由）：后面的动作全都用不了，停手。 */
  failure?: { kind: RosterFailureKind; detail: string }
  /** 单条失败：不影响其它动作继续（例如「already exists」）。 */
  partialFailures?: Array<{ id: string; kind: RosterFailureKind; detail: string }>
  /** 每个角色的头像结论：写了 / 跳过（带原因）/ 没有动作（带原因）。**一个角色都不许没有**。 */
  avatarConclusions?: Array<{ id: string; action: 'update' | 'skip' | 'none'; reason?: string }>
}

export type RosterDeps = {
  /** 带 token 的地址（`http://127.0.0.1:<port>/?token=…`）。 */
  url: string
  /** 旁路 DSH 私有根：读当前能力库与 Bot 已挂能力（挂技能幂等用）。不传就不挂技能。 */
  dshHome?: string
  /** 观潮技能目录（SKILL.md 来源）；不存在就不挂。 */
  skillsRoot?: string
  /** 平台技能目录（开发期仓库路径 / 打包后 resourcesPath/skills/platform）；不存在就不挂。 */
  platformSkillsRoot?: string
  /** 跨能力共享技能目录。 */
  sharedSkillsRoot?: string
  /** 能力包技能根（每包一个，按 packId 字典序；架构师 2026-12-18 契约）。 */
  capabilitySkillsRoots?: readonly string[]
  /**
   * `create-only`：**只建缺失的角色**，已存在的一个字节都不动（不同步指令/头像，不碰 Chief 与祖师爷）。
   * 用户 2026-12-10：启动只补缺，改配置与重建都要人点。缺省仍是 `full`（首次安装与手动应用走它）。
   */
  mode?: 'full' | 'create-only'
  plans: readonly DsBotRosterPlan[]
  /** 已有角色名（来自 bot 存档）；命中就跳过。 */
  existingNames: readonly string[]
  /** 名单 → bot id 的映射（按 id 认人，改名不会重复建）。 */
  rosterMap?: RosterMap
  /** 写回映射表（新建/认领后调用）。 */
  onRosterMap?: (map: RosterMap) => void
  /** Chief 的新显示名；只有当前名仍是旧名时才改（用户自己改过的不动）。 */
  chiefRename?: { from: string; to: string }
  /** 已有 Bot 的简要（名字 + instructions），用来决定要不要补 Chief 的人设。 */
  existingBots?: ReadonlyArray<{
    id: string
    name: string
    instructions: string
    avatarImage?: string
    avatarShape?: string
    agentPreset?: string
    /** 权限档（read-only / workspace-write…）：补权限时按它判幂等。 */
    permission?: string
    /** 侧栏隐藏：内置角色只隐藏不删除，已隐藏就一条请求都不发。 */
    hidden?: boolean
    /** 当前所在侧栏分组名（读 state.json 的 sections 解出来的）；没有分组就是 undefined。 */
    section?: string
    /** 当前所在分组的 id（清理空组用）。 */
    sectionId?: string
    /** 这只 bot 现在用的模型（`preset/model` 或 `provider:model`）；重置时继承它，别抹掉读者改过的。 */
    model?: string
    /** 这只 bot 当前挂着的共享能力名（挂技能幂等用）。 */
    capabilities?: readonly string[]
    /**
     * 这只 bot 现在的侧栏颜色（DS Bot 调色板名字或 `#rrggbb`）。
     * 启动时的配色对齐按「现值 ≠ 计划值才 update-bot」判断——不读它，对齐就永远跳过
     * （用户 2026-12-12 报小弟颜色没变，根因就是这里没读）。
     */
    color?: string
  }>
  /** Chief 的人设文本；不传就不碰它。 */
  chiefInstructions?: string
  /**
   * Chief 的头像（`data:image/jpeg;base64,…`）。只在**没有**或**等于这一张**时写；
   * 用户自己换过的不覆盖。超 160,000 字符直接具名失败，不截断。
   */
  chiefAvatar?: { dataUrl: string }
  fetchImpl: typeof fetch
  /** 这个 id 在会话库里存在吗（`<DSH_HOME>/sessions/…/<id>/`）。 */
  sessionExists: (botId: string) => boolean
  /**
   * 频道专用角色（祖师爷）的建法；不传＝不建（老用例与不吃这块的入口不受影响）。
   * 它是**独立的一项待办**：缺失就必须跑，不能被「其它都齐了」的提前返回吃掉。
   */
  channelBot?: ChannelBotSpec
  /** 侧栏分组（清理空且非内置的组用）；不传就不清理。 */
  sections?: ReadonlyArray<{ id: string; name: string }>
  /** 重读一次 bot 存档（用于「create 报已存在」后按名字回查；不传就退回开跑时那份）。 */
  rereadBots?: () => ReadonlyArray<{ id: string; name: string; instructions?: string; avatarImage?: string; avatarShape?: string; agentPreset?: string }>
  log?: (event: string, fields?: Record<string, unknown>) => void
}

/** 从 303 的 Set-Cookie 里取第一段 `name=value`。 */
let rosterRunning = false

export async function ensureDsBotRoster(deps: RosterDeps): Promise<RosterOutcome> {
  // **单飞**：onReady 会被并发触发两次（2026-12-05 真机：同一角色同一秒「已存在」+「建好了」）。
  // 第二次直接返回，不做任何请求——两路并发还会互相覆盖 state.json。
  if (rosterRunning) {
    deps.log?.('dsh.roster.single-flight', { note: '已有一轮在跑，本次跳过' })
    return { created: [], skipped: ['single-flight'] }
  }
  rosterRunning = true
  try {
    return await runRosterOnce(deps)
  } finally {
    rosterRunning = false
  }
}


/** Chief 改名目标（唯一出处）；接线层的 buildRosterRunInput 用它。 */
export const CHIEF_LEGACY_NAME = 'Chief'

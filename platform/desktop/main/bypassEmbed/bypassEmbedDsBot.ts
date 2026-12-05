/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 旁路「团队形态」（把 ds-bot 装进旁路的 DSH profile）的出厂预置。**默认关闭**，
 * 打开后写三样：出厂策略行、四个 Bot 与头像、profile 的 bundle 声明。
 *
 * 2026-12-05 在独立环境（临时 HOME/DSH_HOME）真启动验证过：bundles 里加上 ds-bot 后，
 * 界面就是它那套（左侧头像栏、头部 Chief），不是 DSH 原样；关掉遥测后不弹隐私框、
 * 不写 telemetry.json；预置 bots 里的 data URL 头像与内置图形都能渲染。
 *
 * ## 一个必须记住的坑（这也是本文件存在的主要理由）
 *
 * profile 覆盖层的一行是**整块替换**该条目的 config，**不是合并**。
 * ds-bot 自己的 bundle patch 给 `bot` 条目写的是：
 *
 *     - id: bot
 *       name: ds-bot
 *       config:
 *         codeMode:
 *           enabled: false
 *
 * 我们在覆盖层里再写一行 `- id: bot`，它会把上面那份 config **整块换掉**。
 * 实测（`dsh --dump-config`）：只写 `updateCheck: false` 时，`codeMode` 就不见了——等于
 * 悄悄把它的代码模式打开。所以这一行必须**把键写全**；`buildPolicyRow` 是唯一出处，
 * 用例守着「少写一个键就红」。
 *
 * 以后每次往这一行加键，都回到 `buildPolicyRow` 加，别在别处拼。
 *
 * ## 升级与遥测：三个通道全关（判据，不是「藏按钮」）
 *
 * - `updateCheck: false` ⇒ check() 第一行就 return（一个 npm 请求都不发），启动定时器也
 *   只在 enabled 时安排；没有 target，`update-install` 必抛 `No DS Bot update is available`。
 * - `dsh-update-install` 只对 npm 装的 DSH 生效；打包应用是 `kind === 'app'`，它直接
 *   `throw new Error('This DSH updates with its app')` — 物理上换不掉我们的运行时。
 * - `telemetry: false` ⇒ 不弹它的隐私同意框、不写 telemetry.json、不发上报。
 *
 * ## 与「首启说明」的关系
 *
 * ds-bot 的 bundle patch 会把 `ui-settings-general` 整条 `disabled: true`，所以
 * `bypassEmbedStartupNotice` 写的那条「已看过」在换壳后**作废**（它的设置壳顶掉了 DSH 自带设置页）。
 * 现在这一套还在用那条预置，所以**不删**；换壳那一笔要把它一起清掉。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { randomBytes } from 'node:crypto'

/** 覆盖层里我们这段策略的起止标记（换壳时按标记整段处理）。 */
export const DS_BOT_POLICY_BLOCK_BEGIN = '# ── 观潮出厂策略（ds-bot：关自升级、关遥测、关代码模式；由观潮写入）──'
export const DS_BOT_POLICY_BLOCK_END = '# ── 观潮出厂策略结束 ──'

/**
 * 出厂开关：**2026-12-05 起默认打开**（用户要「产品内置」，Chief 拍板开）。
 * 只有显式 `off` 才关；这个环境变量是运维用的逃生口，不是产品设置项。
 */
export const DS_BOT_PRESET_ENV = 'MACROBAY_BYPASS_DS_BOT'

export function dsBotPresetEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  return env[DS_BOT_PRESET_ENV] !== 'off'
}

/** ds-bot 里承载这些开关的条目 id 与包名。 */
export const DS_BOT_ENTRY_ID = 'bot'
export const DS_BOT_PACKAGE = 'ds-bot'

/**
 * 出厂策略行。**这是唯一出处**：键写全、顺序稳定。
 *
 * 三个键各自的理由见文件头；`codeMode` 不是因为它危险，而是因为「整块替换」会把它的默认值
 * 一起冲掉——写全才是它原本的样子。
 */
export function buildPolicyRow(): string[] {
  return [
    '- id: ' + DS_BOT_ENTRY_ID,
    '  config:',
    '    updateCheck: false',
    '    telemetry: false',
    '    codeMode:',
    '      enabled: false'
  ]
}

export function buildPolicyBlock(): string {
  return [...[DS_BOT_POLICY_BLOCK_BEGIN], ...buildPolicyRow(), DS_BOT_POLICY_BLOCK_END, ''].join('\n')
}

/**
 * 出厂花名册：一个主 Bot + 三个角色。
 *
 * 头像两种写法都支持：内置图形（`shape`，取它 CHARACTERS 里的名字）+ 配色（`color`），
 * 或者 data URL 图片（`image`，≤160,000 字符，png/jpeg/webp/gif）。
 * 现在出厂用图形头像——不往仓库里塞图片二进制；要换成用户给的形象，把 image 传进 `presetBots` 即可。
 */
export type BypassDsBotMember = {
  name: string
  role: string
  color: string
  /** 内置图形名；与 `image` 二选一。 */
  shape?: string
  /** data:image/...;base64,...；与 `shape` 二选一。 */
  image?: string
  main?: boolean
}

export const BYPASS_DS_BOT_ROSTER: readonly BypassDsBotMember[] = Object.freeze([
  { name: 'Chief', role: '市场解读主理人', color: 'deepseek', shape: 'whale', main: true },
  { name: '宏观事件分析师', role: '宏观事件', color: 'violet', shape: 'kitty' },
  { name: '舆情分析师', role: '舆情', color: 'orange', shape: 'octopus' },
  { name: '日报编辑', role: '日报', color: 'green', shape: 'bear' }
])

/**
 * 生成 `state.json` 的 `bots` / `mainBotIds`。
 *
 * 形状照它自己的存档（实测）：`{ name, role, color, avatar, instructions, createdAt, createdBy,
 * capabilities, model, permission, workDir, segments }`。id 用 `session-<hex>`，与它自己创建的一致。
 */
export function buildBotsPreset(input: {
  roster?: readonly BypassDsBotMember[]
  now?: () => number
  newId?: () => string
} = {}): { bots: Record<string, Record<string, unknown>>; mainBotIds: string[] } {
  const roster = input.roster ?? BYPASS_DS_BOT_ROSTER
  const now = input.now ?? (() => Date.now())
  const newId = input.newId ?? (() => `session-${randomBytes(16).toString('hex')}`)
  const bots: Record<string, Record<string, unknown>> = {}
  const mainBotIds: string[] = []
  for (const member of roster) {
    const id = newId()
    bots[id] = {
      id,
      name: member.name,
      role: member.role,
      color: member.color,
      avatar: member.image !== undefined ? { image: member.image } : { shape: member.shape ?? 'squircle' },
      instructions: '',
      createdAt: now(),
      createdBy: null,
      capabilities: [],
      model: null,
      permission: null,
      workDir: '',
      segments: []
    }
    if (member.main === true) mainBotIds.push(id)
  }
  return { bots, mainBotIds }
}

export type DsBotPresetResult = 'written' | 'already' | `skipped: ${string}` | `failed: ${string}`

/**
 * 按开关写/撤出厂预置。
 *
 * - 关：把过去写过的策略块撤掉（没有就什么都不做）；**不动**用户已有的 bot 存档。
 * - 开：写策略块 + 花名册（只在它还没有存档时写；已有存档一律不动，那是用户的）。
 */
export function ensureDsBotPresets(input: {
  dshHome: string
  enabled: boolean
  profile?: string
  roster?: readonly BypassDsBotMember[]
}): DsBotPresetResult {
  const profile = input.profile ?? 'web'
  const patchFile = join(input.dshHome, 'profiles', profile, 'cordis.patch.yml')

  let existing = ''
  try {
    if (existsSync(patchFile)) existing = readFileSync(patchFile, 'utf8')
  } catch (error) {
    return `failed: read ${error instanceof Error ? error.message : String(error)}`
  }

  const begin = existing.indexOf(DS_BOT_POLICY_BLOCK_BEGIN)
  const end = existing.indexOf(DS_BOT_POLICY_BLOCK_END)
  const hasBlock = begin >= 0 && end > begin

  if (!input.enabled) {
    if (!hasBlock) return 'skipped: disabled'
    const before = existing.slice(0, begin).trimEnd()
    const after = existing.slice(end + DS_BOT_POLICY_BLOCK_END.length).replace(/^\s*\n/, '').trim()
    const next = [before, after].filter((part) => part.length > 0).join('\n')
    try {
      writeFileSync(patchFile, next.length === 0 ? '' : `${next}\n`, 'utf8')
    } catch (error) {
      return `failed: write ${error instanceof Error ? error.message : String(error)}`
    }
    return 'written'
  }

  const block = buildPolicyBlock()
  let next = existing
  if (hasBlock) {
    const current = existing.slice(begin, end + DS_BOT_POLICY_BLOCK_END.length)
    if (current !== block.trimEnd()) {
      const before = existing.slice(0, begin).trimEnd()
      const after = existing.slice(end + DS_BOT_POLICY_BLOCK_END.length).replace(/^\s*\n/, '').trim()
      next = [before, block.trimEnd(), after].filter((part) => part.length > 0).join('\n') + '\n'
    }
  } else {
    const base = existing.trim().length === 0 || existing.trim() === '[]' ? '' : `${existing.trimEnd()}\n`
    next = `${base}${block}`
  }

  let patchWritten = false
  if (next !== existing) {
    try {
      mkdirSync(join(input.dshHome, 'profiles', profile), { recursive: true })
      writeFileSync(patchFile, next, 'utf8')
      patchWritten = true
    } catch (error) {
      return `failed: write ${error instanceof Error ? error.message : String(error)}`
    }
  }

  const botsResult = ensureBotsState({ dshHome: input.dshHome, ...(input.roster === undefined ? {} : { roster: input.roster }) })
  if (typeof botsResult === 'string' && botsResult.startsWith('failed:')) return botsResult
  if (patchWritten || botsResult === 'written') return 'written'
  return botsResult === 'skipped: state-owned' ? 'already' : botsResult
}

/** 花名册只在「它还没有存档」时写：用户已有 bot 一个字节都不碰。 */
function ensureBotsState(input: {
  dshHome: string
  roster?: readonly BypassDsBotMember[]
}): DsBotPresetResult {
  const botDir = join(input.dshHome, 'bot')
  const stateFile = join(botDir, 'state.json')
  try {
    if (existsSync(stateFile)) {
      const raw = readFileSync(stateFile, 'utf8')
      const parsed = JSON.parse(raw) as { bots?: unknown }
      const bots = parsed?.bots
      if (bots !== null && typeof bots === 'object' && Object.keys(bots as object).length > 0) {
        return 'skipped: state-owned'
      }
    }
  } catch (error) {
    return `failed: read ${error instanceof Error ? error.message : String(error)}`
  }

  const preset = buildBotsPreset(input.roster === undefined ? {} : { roster: input.roster })
  try {
    mkdirSync(botDir, { recursive: true })
    writeFileSync(stateFile, JSON.stringify({ version: 1, mainBotIds: preset.mainBotIds, bots: preset.bots }, null, 0), 'utf8')
  } catch (error) {
    return `failed: write ${error instanceof Error ? error.message : String(error)}`
  }
  try {
    const readBack = JSON.parse(readFileSync(stateFile, 'utf8')) as { bots?: Record<string, unknown> }
    const count = Object.keys(readBack.bots ?? {}).length
    return count > 0 ? 'written' : 'failed: read-back empty'
  } catch (error) {
    return `failed: read-back ${error instanceof Error ? error.message : String(error)}`
  }
}

/**
 * profile 的 bundle 声明：把 ds-bot 加进 `dsh.profile.bundles` 与依赖。
 *
 * 只在**包真的在**的时候加：声明了一个装不上的 bundle，旁路会起不来——那是用户看得见的坏，
 * 比「没有团队形态」严重得多。
 */
export function ensureDsBotBundleEntry(input: {
  profileDir: string
  enabled: boolean
  packagePresent: boolean
  /** 包里那份的版本；不传就沿用清单里已有的，没有才落默认值。 */
  version?: string
}): DsBotPresetResult {
  const manifestPath = join(input.profileDir, 'package.json')
  if (!existsSync(manifestPath)) {
    // 全新 profile 里这份清单是它启动时自己生成的（实测形状见下）。开关关着就不管；
    // 打开时我们按同一形状先生成一份，否则首启这一笔的 bundle 声明没处可写，团队形态就起不来。
    if (!input.enabled) return 'skipped: disabled'
    if (!input.packagePresent) return 'skipped: package-missing'
    const seeded = {
      name: 'dsh-profile-web',
      private: true,
      dependencies: { [DS_BOT_PACKAGE]: input.version ?? '0.4.3' },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', DS_BOT_PACKAGE] } }
    }
    try {
      mkdirSync(input.profileDir, { recursive: true })
      writeFileSync(manifestPath, `${JSON.stringify(seeded, null, 2)}\n`, 'utf8')
    } catch (error) {
      return `failed: write ${error instanceof Error ? error.message : String(error)}`
    }
    return 'written'
  }
  let manifest: Record<string, unknown>
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>
  } catch (error) {
    return `failed: read ${error instanceof Error ? error.message : String(error)}`
  }
  const dsh = (manifest.dsh ?? {}) as { profile?: { bundles?: unknown } }
  const bundles = Array.isArray(dsh.profile?.bundles) ? (dsh.profile?.bundles as unknown[]).filter((x): x is string => typeof x === 'string') : []
  const has = bundles.includes(DS_BOT_PACKAGE)
  const dependencies = (manifest.dependencies ?? {}) as Record<string, string>

  if (!input.enabled) {
    if (!has && dependencies[DS_BOT_PACKAGE] === undefined) return 'skipped: disabled'
    const nextBundles = bundles.filter((bundle) => bundle !== DS_BOT_PACKAGE)
    const { [DS_BOT_PACKAGE]: _removed, ...restDeps } = dependencies
    const next = {
      ...manifest,
      dsh: { ...(manifest.dsh as object ?? {}), profile: { ...(dsh.profile ?? {}), bundles: nextBundles } },
      dependencies: restDeps
    }
    return writeManifest(manifestPath, next)
  }

  if (!input.packagePresent) return 'skipped: package-missing'
  if (has && dependencies[DS_BOT_PACKAGE] !== undefined) return 'already'
  const next = {
    ...manifest,
    dsh: {
      ...(manifest.dsh as object ?? {}),
      profile: { ...(dsh.profile ?? {}), bundles: has ? bundles : [...bundles, DS_BOT_PACKAGE] }
    },
    dependencies: { ...dependencies, [DS_BOT_PACKAGE]: input.version ?? dependencies[DS_BOT_PACKAGE] ?? '0.4.3' }
  }
  return writeManifest(manifestPath, next)
}

function writeManifest(path: string, value: unknown): DsBotPresetResult {
  try {
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  } catch (error) {
    return `failed: write ${error instanceof Error ? error.message : String(error)}`
  }
  return 'written'
}

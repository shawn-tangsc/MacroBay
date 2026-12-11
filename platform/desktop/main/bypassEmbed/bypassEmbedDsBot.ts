/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 旁路「团队形态」（把 ds-bot 装进旁路的 DSH profile）的出厂预置。**默认打开**
 * （2026-12-05 用户拍板「产品内置」）。
 *
 * 本文件管两件事：
 *  1. 出厂策略行（写进 profile 覆盖层）：关自升级、关遥测、关代码模式；
 *  2. Bot 存档的**修复**：清掉没有会话的 Bot、给活下来的补 model / agentPreset。
 *
 * ## 一个必须记住的坑（覆盖层）
 *
 * profile 覆盖层的一行是**整块替换**该条目的 config，**不是合并**。ds-bot 自带 patch 给 `bot`
 * 条目写的是 `codeMode.enabled: false`；我们只写 `updateCheck` 时，`dump-config` 显示 codeMode
 * 整个没了 —— 等于悄悄打开它的代码模式。所以这一行必须把键写全，`buildPolicyRow` 是唯一出处。
 *
 * ## Bot 存档：为什么我们**不新建** Bot
 *
 * ds-bot 里 **bot id 就是它的 DSH 会话 id**（建 Bot 时先 createSession，再拿 sessionId 当 id）。
 * 2026-12-05 我们曾直接伪造 `session-<hex>` 写进 state.json，结果界面里四个角色能看见，
 * 点进去永远是「这个会话暂时还打不开」——没有对应会话。
 *
 * 所以这里只**修复**不创建：没有会话目录的 Bot 清掉（让 ds-bot 按自己的路径重建主 Bot），
 * 活下来的补 `model` 与 `agentPreset`。新建 Bot 必须走它自己的 createSession 路径（后一步）。
 *
 * ## 升级与遥测：三个通道全关（判据，不是「藏按钮」）
 *
 * - `updateCheck: false` ⇒ check() 第一行就 return（一个 npm 请求都不发），启动定时器也不安排；
 * - `dsh-update-install` 在打包应用里是 `kind === 'app'`，它自己抛 `This DSH updates with its app`；
 * - `telemetry: false` ⇒ 不弹隐私同意框、不写 telemetry.json、不上报。
 *
 * ## 与「首启说明」的关系
 *
 * ds-bot 的 patch 会把 `ui-settings-general` 整条 `disabled: true`，所以
 * `bypassEmbedStartupNotice` 写的那条预置在换壳后作废（现在仍保留，旧壳还要用）。
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

/** 覆盖层里我们这段策略的起止标记。 */
export const DS_BOT_POLICY_BLOCK_BEGIN = '# ── 观潮出厂策略（ds-bot：关自升级、关遥测、关代码模式；由观潮写入）──'
export const DS_BOT_POLICY_BLOCK_END = '# ── 观潮出厂策略结束 ──'

/** 开关：默认打开；只有显式 `off` 才关（运维逃生口，不是产品设置项）。 */
export const DS_BOT_PRESET_ENV = 'MACROBAY_BYPASS_DS_BOT'

export function dsBotPresetEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  return env[DS_BOT_PRESET_ENV] !== 'off'
}

export const DS_BOT_ENTRY_ID = 'bot'
export const DS_BOT_PACKAGE = 'ds-bot'

/**
 * bot 上的模型引用。不是猜的：DSH 自带的 `agent-default-model` 默认值是
 * `provider: deepseek-official / model: deepseek-flash`，而我们用 DEEPSEEK_API_KEY 注入的正是
 * 这个官方 provider（credentials-local README：a DEEPSEEK_API_KEY alone serves both without a sign-in）。
 */
export const BYPASS_DS_BOT_MODEL = 'deepseek-official/deepseek-flash'

export function buildPolicyRow(): string[] {
  return [
    `- id: ${DS_BOT_ENTRY_ID}`,
    '  config:',
    '    updateCheck: false',
    '    telemetry: false',
    // 换段的检查线 = 可用窗口 × checkRatio（ds-bot parts.js / steward.js，默认 0.8）。
    // 2026-12-12 真机：默认 0.8 太靠后，338 条挤在同一段，请求体 616KB 被上游切在 \u 转义中间 → JSON 坏。
    // 0.5 与压缩同一节拍：先就地压 checkpoint，停下来才换新段。
    '    checkRatio: 0.5',
    '    codeMode:',
    '      enabled: false'
  ]
}

export function buildPolicyBlock(): string {
  return [DS_BOT_POLICY_BLOCK_BEGIN, ...buildPolicyRow(), DS_BOT_POLICY_BLOCK_END, ''].join('\n')
}

/** 出厂花名册（名字/角色/配色/头像/人设）。**只用于修复已有 Bot，不用来新建。** */
export type BypassDsBotMember = {
  name: string
  role: string
  color: string
  shape?: string
  image?: string
  main?: boolean
  /** 对应我们预置的 agent preset id。 */
  agentPreset: string
}

export const BYPASS_DS_BOT_ROSTER: readonly BypassDsBotMember[] = Object.freeze([
  { name: 'Chief', role: '市场解读主理人', color: 'deepseek', shape: 'whale', main: true, agentPreset: 'chief' },
  { name: '宏观事件分析师', role: '宏观事件', color: 'violet', shape: 'kitty', agentPreset: 'macro-event-analyst' },
  { name: '舆情分析师', role: '舆情', color: 'orange', shape: 'octopus', agentPreset: 'news-sentiment-analyst' },
  { name: '日报编辑', role: '日报', color: 'green', shape: 'bear', agentPreset: 'daily-brief-editor' }
])

/** 生成一份 Bot 记录（测试与将来的「走它自己的创建路径」共用同一形状）。 */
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
      model: BYPASS_DS_BOT_MODEL,
      agentPreset: member.agentPreset,
      instructions: '',
      createdAt: now(),
      createdBy: null,
      capabilities: [],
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
 * 按开关写/撤出厂策略块，并修复 Bot 存档。
 *
 * - 关：把过去写过的策略块撤掉（没有就什么都不做）；
 * - 开：写策略块；Bot 存档只修复（见文件头），**不新建**。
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

  const botsResult = ensureBotsState(input.dshHome, input.roster)
  if (typeof botsResult === 'string' && botsResult.startsWith('failed:')) return botsResult
  if (patchWritten || botsResult === 'written') return 'written'
  return botsResult === 'skipped: state-owned' ? 'already' : botsResult
}

/**
 * Bot 存档的**修复**（不创建）。
 *
 * 1. 清掉没有会话目录的 Bot（我们当初伪造的那些，点开永远打不开）；
 * 2. 给活下来的 Bot 补 `model` / `agentPreset`（用户自己选过的模型不动）；
 * 3. 没有改动就不写。
 */
function ensureBotsState(dshHome: string, roster?: readonly BypassDsBotMember[]): DsBotPresetResult {
  const stateFile = join(dshHome, 'bot', 'state.json')
  if (!existsSync(stateFile)) return 'skipped: no-state'
  let parsed: { bots?: Record<string, Record<string, unknown>>; mainBotIds?: string[] }
  try {
    parsed = JSON.parse(readFileSync(stateFile, 'utf8')) as typeof parsed
  } catch (error) {
    return `failed: read ${error instanceof Error ? error.message : String(error)}`
  }
  const bots = parsed.bots
  if (bots === null || typeof bots !== 'object' || Object.keys(bots).length === 0) return 'skipped: no-bots'

  let changed = false
  const dropped: string[] = []
  for (const id of Object.keys(bots)) {
    if (sessionExists(dshHome, id)) continue
    delete bots[id]
    dropped.push(id)
    changed = true
  }
  if (dropped.length > 0) {
    parsed.mainBotIds = (parsed.mainBotIds ?? []).filter((id: string) => !dropped.includes(id))
  }

  const members = roster ?? BYPASS_DS_BOT_ROSTER
  for (const [id, bot] of Object.entries(bots)) {
    const member = members.find((candidate) => candidate.name === bot.name)
    if (member === undefined) continue
    if (bot.model === undefined || bot.model === null || bot.model === '') {
      bot.model = BYPASS_DS_BOT_MODEL
      changed = true
    }
    if (bot.agentPreset === undefined || bot.agentPreset === null || bot.agentPreset === '') {
      bot.agentPreset = member.agentPreset
      changed = true
    }
    bots[id] = bot
  }

  if (!changed) return 'skipped: state-owned'
  const temp = `${stateFile}.${process.pid}.tmp`
  try {
    writeFileSync(temp, JSON.stringify(parsed), 'utf8')
    renameSync(temp, stateFile)
  } catch (error) {
    return `failed: write ${error instanceof Error ? error.message : String(error)}`
  }
  return 'written'
}

/** 这个 id 在会话库里存在吗（`<DSH_HOME>/sessions/<workspace>/<id>/`）。 */
function sessionExists(dshHome: string, sessionId: string): boolean {
  const root = join(dshHome, 'sessions')
  try {
    if (!existsSync(root)) return false
    for (const workspace of readdirSync(root, { withFileTypes: true })) {
      if (!workspace.isDirectory()) continue
      if (existsSync(join(root, workspace.name, sessionId))) return true
    }
    return false
  } catch {
    return false
  }
}

/**
 * profile 的 bundle 声明：把 ds-bot 加进 `dsh.profile.bundles` 与依赖。
 * 只在**包真的在**的时候加；全新 profile 没有清单时按它自己生成的形状补一份。
 */
export function ensureDsBotBundleEntry(input: {
  profileDir: string
  enabled: boolean
  packagePresent: boolean
  version?: string
}): DsBotPresetResult {
  const manifestPath = join(input.profileDir, 'package.json')
  if (!existsSync(manifestPath)) {
    if (!input.enabled) return 'skipped: disabled'
    if (!input.packagePresent) return 'skipped: package-missing'
    const seeded = {
      name: 'dsh-profile-web',
      private: true,
      dependencies: { [DS_BOT_PACKAGE]: input.version ?? '0.4.9' },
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
  const bundles = Array.isArray(dsh.profile?.bundles)
    ? (dsh.profile?.bundles as unknown[]).filter((x): x is string => typeof x === 'string')
    : []
  const has = bundles.includes(DS_BOT_PACKAGE)
  const dependencies = (manifest.dependencies ?? {}) as Record<string, string>

  if (!input.enabled) {
    if (!has && dependencies[DS_BOT_PACKAGE] === undefined) return 'skipped: disabled'
    const nextBundles = bundles.filter((bundle) => bundle !== DS_BOT_PACKAGE)
    const { [DS_BOT_PACKAGE]: _removed, ...restDeps } = dependencies
    return writeManifest(manifestPath, {
      ...manifest,
      dsh: { ...(manifest.dsh as object), profile: { ...(dsh.profile ?? {}), bundles: nextBundles } },
      dependencies: restDeps
    })
  }

  if (!input.packagePresent) return 'skipped: package-missing'
  if (has && dependencies[DS_BOT_PACKAGE] !== undefined) return 'already'
  return writeManifest(manifestPath, {
    ...manifest,
    dsh: {
      ...(manifest.dsh as object),
      profile: { ...(dsh.profile ?? {}), bundles: has ? bundles : [...bundles, DS_BOT_PACKAGE] }
    },
    dependencies: { ...dependencies, [DS_BOT_PACKAGE]: input.version ?? dependencies[DS_BOT_PACKAGE] ?? '0.4.9' }
  })
}

function writeManifest(path: string, value: unknown): DsBotPresetResult {
  try {
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  } catch (error) {
    return `failed: write ${error instanceof Error ? error.message : String(error)}`
  }
  return 'written'
}

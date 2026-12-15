import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { applyProxyEnvironment, type BypassProxyDecision } from '../../../ai/agent/frameworks/dsh/bypassEmbedProxy'
import { ensureAgentPresets } from '../../../ai/agent/frameworks/dsh/bypassEmbedPresets'
import { ensureMcpClientConfig } from '../../../ai/agent/frameworks/dsh/bypassEmbedMcp'
import { ensureStartupNoticeAcknowledged } from '../../../ai/agent/frameworks/dsh/bypassEmbedStartupNotice'
import { presentSections, readPatchText } from '../../../ai/agent/frameworks/dsh/bypassPatchWriter'
import { ensureWorkspaceSeed } from '../../../ai/agent/frameworks/dsh/bypassEmbedWorkspaceSeed'
import { applyDsBotPreSpawn } from '../../../ai/agent/frameworks/dsh/bypassEmbedDsBotPreSpawn'
import {
  BYPASS_WORKSPACE_TITLE,
  ensureDefaultWorkspaceTitle,
  ensureProfileWorkspaceDirectory
} from '../../../ai/agent/frameworks/dsh/bypassEmbedWorkspace'
import {
  assertIsolatedHome,
  bypassEmbedHomes,
  preconditionFailure,
  type BypassEmbedConfig
} from '../../../ai/agent/frameworks/dsh/bypassEmbedConfig'

/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 「起子进程之前要做的全部预置」——从 `bypassEmbedProcess.ts` 抽出来（那个文件已经顶在
 * 500 行门禁上，2026-12-16）。这一层只做**准备**，不碰状态机：任一步失败就返回具名原因，
 * 由调用方落 `failed`（怎么记状态、要不要杀进程不在这里）。
 *
 * 顺序是判据的一部分，不许调换：
 *  1) 凭据（拿不到不拦启动）→ 2) 启动器前置条件 → 3) HOME 隔离断言与建目录 → 4) 扫孤儿
 *  → 5) 代理（解析不出来就**不启动**）→ 6) profile / 预置 / 工作区名 / 首启说明 / ds-bot 出厂预置
 *  → 7) MCP 先起服务再写它的配置（配置里的端口必须是现成的）。
 */
export type PrepareStartInput = Readonly<{
  config: BypassEmbedConfig
  /** 清掉上一次留下的进程记录（pid + 启动时刻 + 命令三者全同才动）。 */
  cleanupStale: () => void
  resolveCredential?: () => Promise<
    | { ok: true; env: Readonly<Record<string, string>> }
    | { ok: false; snapshot: unknown }
  >
  sweepOrphans?: () => void
  resolveProxy?: () => Promise<{ decision: BypassProxyDecision; bypassRules: string } | null>
  skillsRoot?: string | undefined
  sharedWritingBlock?: string | undefined
  startMcp?: () => Promise<{ url: string; token: string } | null>
  dsBotEnabled?: boolean
  dsBotBundleRoot?: string
  onLog?: (event: string, fields?: Record<string, unknown>) => void
  onMcpLog?: (line: string) => void
  onPresetsFailure?: (reason: string) => void
  onWorkspaceTitleFailure?: (reason: string) => void
  onStartupNoticeFailure?: (reason: string) => void
  onDsBotFailure?: (reason: string) => void
  onDsBotVersion?: (version: string) => void
}>

export type PrepareStartResult =
  /** 子进程要用的完整 env：HOME / DSH_HOME / 凭据 / 代理都在里面。 */
  | Readonly<{ ok: true; env: NodeJS.ProcessEnv }>
  /** 具名原因；调用方据此落 `failed`。 */
  | Readonly<{ ok: false; reason: string }>

export async function prepareBypassEmbedStart(input: PrepareStartInput): Promise<PrepareStartResult> {
  const { config } = input
  // 凭据拿到就注入 env；拿不到也照常启动——「起没起来」与「有没有模型 Key」是两件事。
  let credentialEnv: Readonly<Record<string, string>> = {}
  if (input.resolveCredential !== undefined) {
    // vault 可能刚好在解锁（几百毫秒级）：给它两三次机会，界面这段时间仍是「正在准备」。
    // 持久失败再判死，并把**当时看到的供应商清单**记进日志（2026-12-05：只记 reason 查不动）。
    let resolved = await input.resolveCredential()
    for (const waitMs of [300, 900]) {
      if (resolved.ok) break
      await new Promise((resolve) => setTimeout(resolve, waitMs))
      resolved = await input.resolveCredential()
    }
    if (!resolved.ok) {
      input.onLog?.('bypass.credential', { snapshot: resolved.snapshot })
    } else {
      credentialEnv = resolved.env
    }
  }
  const precondition = preconditionFailure(config.launch)
  if (precondition !== null) return { ok: false, reason: precondition }
  input.cleanupStale()

  const homes = bypassEmbedHomes(config.root)
  try {
    assertIsolatedHome(config.root, homes)
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'bypass-embed-home-invalid' }
  }
  try {
    mkdirSync(homes.home, { recursive: true })
    mkdirSync(homes.dshHome, { recursive: true })
  } catch (error) {
    // 目录建不出来（只读盘、路径被占成文件）：给具名失败，别让异常从 start() 里冲出去。
    return { ok: false, reason: `home-unwritable: ${error instanceof Error ? error.message : String(error)}` }
  }

  // 先扫孤儿：观潮被强退时子进程会留着（ppid=1），只按记录里的 pid 清会漏。
  input.sweepOrphans?.()
  // 代理：它自己会裸连（web_fetch 走它自己的网络栈），必须把观潮这一档如实传下去。
  let proxyInput: { decision: BypassProxyDecision; bypassRules: string } | null = { decision: { kind: 'direct' }, bypassRules: '' }
  if (input.resolveProxy !== undefined) {
    const resolved = await input.resolveProxy()
    if (resolved === null) return { ok: false, reason: 'proxy-unresolvable' }
    proxyInput = resolved
  }
  // 两件「预置它的数据」，都必须在它没起来之前做（避免和它的写入抢）：
  //  1) 默认工作区目录 → 它自己的 profile 覆盖层；
  //  2) 默认工作区标题 → 直接改它的 JSON 存档（幂等，已是目标名就不写）。
  mkdirSync(config.workspaceDirectory, { recursive: true })
  const profileResult = ensureProfileWorkspaceDirectory({
    dshHome: join(config.root, 'dsh-home'),
    documentsDirectory: config.workspaceDirectory
  })
  if (typeof profileResult === 'string' && profileResult.startsWith('failed:')) {
    return { ok: false, reason: `profile-patch-unwritable: ${profileResult.slice('failed:'.length).trim()}` }
  }
  const presetsResult =
    input.sharedWritingBlock === undefined
      ? ('skipped: shared-writing-missing' as const)
      : ensureAgentPresets({
          dshHome: join(config.root, 'dsh-home'),
          sharedWritingBlock: input.sharedWritingBlock,
          ...(input.skillsRoot === undefined ? {} : { skillsRoot: input.skillsRoot })
        })
  if (typeof presetsResult === 'string' && presetsResult.startsWith('failed:')) {
    input.onPresetsFailure?.(presetsResult)
  }
  // 首启那一刻「名字对不对」：存档还不存在时先种一份（存在就一个字节不写），
  // 否则它第一次会建成自动名 default-workspace，只有第二次启动才被下面那步改过来。
  const seedResult = ensureWorkspaceSeed({
    dshHome: join(config.root, 'dsh-home'),
    workspaceDirectory: config.workspaceDirectory,
    title: BYPASS_WORKSPACE_TITLE
  })
  if (typeof seedResult === 'string' && seedResult.startsWith('failed:')) {
    input.onWorkspaceTitleFailure?.(seedResult)
  }
  const titleResult = ensureDefaultWorkspaceTitle({ dshHome: join(config.root, 'dsh-home') })
  if (typeof titleResult === 'string' && titleResult.startsWith('failed:')) {
    // 说明里的接口：失败不许静默——日志留具名原因（页面不为一个名字打扰用户）。
    input.onWorkspaceTitleFailure?.(titleResult)
  }

  // 它自己的「预览版说明」：把「已看过」预置进覆盖层，首启不弹（机制与边界见 bypassEmbedStartupNotice）。
  const noticeResult = ensureStartupNoticeAcknowledged({ dshHome: join(config.root, 'dsh-home') })
  if (typeof noticeResult === 'string' && noticeResult.startsWith('failed:')) {
    input.onStartupNoticeFailure?.(noticeResult)
  }

  // 团队形态（ds-bot）：安装包里的那份接进 profile + 写出厂预置（关着时一个字节不写）。
  applyDsBotPreSpawn({
    enabled: input.dsBotEnabled === true,
    dshHome: join(config.root, 'dsh-home'),
    bundleRoot: input.dsBotBundleRoot,
    onFailure: input.onDsBotFailure,
    onVersion: input.onDsBotVersion
  })

  // MCP：先起服务、再把端点写进它的配置，最后才 spawn——顺序不能反，否则它读配置时端口还没定。
  // 任何一步失败都只留具名日志：工具没有就没有，页面照常起来。
  if (input.startMcp !== undefined) {
    let endpoint: { url: string; token: string } | null = null
    try {
      endpoint = await input.startMcp()
    } catch (error) {
      input.onMcpLog?.(`mcp-server-failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (endpoint === null) {
      input.onMcpLog?.('mcp-server-unavailable')
    } else {
      const result = ensureMcpClientConfig({
        dshHome: join(config.root, 'dsh-home'),
        url: endpoint.url,
        token: endpoint.token
      })
      if (typeof result === 'string' && result.startsWith('failed:')) {
        input.onMcpLog?.(`mcp-config-failed: ${result.slice('failed:'.length).trim()}`)
      } else if (result === 'written') {
        input.onMcpLog?.(`mcp-config-written port=${new URL(endpoint.url).port}`)
      }
    }
  }

  // 「本该有哪几段」不靠人记：每次启动把实际存在的段记进日志，缺一段当场看得见。
  input.onLog?.('bypass.patch', {
    sections: presentSections(readPatchText(join(config.root, 'dsh-home'))).join(',')
  })

  const env: NodeJS.ProcessEnv = { ...process.env, HOME: homes.home, DSH_HOME: homes.dshHome, ...credentialEnv }
  applyProxyEnvironment(env, proxyInput)
  // 这两个是「父进程是谁」的痕迹：漏进去会让它以为自己在观潮的 Electron 里跑。
  delete env.ELECTRON_RUN_AS_NODE
  delete env.NODE_OPTIONS
  return { ok: true, env }
}

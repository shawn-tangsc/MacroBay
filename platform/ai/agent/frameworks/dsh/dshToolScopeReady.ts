/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 剪固定前缀第一期：DSH ready 且花名册同步完后，把角色 bot 的 `agentPreset` 指到各自的
 * `macrobay-scope-<role>` preset（经 DS Bot 自己的 `update-bot`，不直写 state.json）。
 *
 * 只做「已经写好的策略」的切换：
 *  - 准备阶段（dshStartPreparation）成功写了插件 / policy / patch 块后才切换；否则记日志跳过；
 *  - 已是目标值的不发请求（幂等）；失败只记日志，该 bot 留在原 preset（工具仍会被插件按映射收窄）；
 *  - `MACROBAY_TOOL_SCOPE=off` 时不切换，并把仍是我们前缀的 `agentPreset` 清回空串（回到默认标准 preset）。
 *
 * 赋值 `agentPreset` 会让 DS Bot 在空闲时把旧 own/group session 换到新段——这是有意的一步，
 * 只在策略准备完成且 DS Bot ready 之后执行；在提交说明与定稿里写明。
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { readRosterMap } from './dshDsBotState.ts'
import { createDshBotPost } from './dshDsBotPost.ts'
import { TOOL_SCOPE_BLOCK_BEGIN } from './dshPatchWriter.ts'
import { buildToolScopeRoleMap, readToolScopeBotState } from './dshToolScopeMapping.ts'
import { TOOL_SCOPE_PRESET_PREFIX, toolScopePresetIdOf, toolScopeProfilePaths } from './dshToolScopeProfile.ts'

export type ToolScopeReadyResult = Readonly<{
  updated: number
  cleared: number
  skipped: number
  failed: number
  reason?: string
}>

export async function ensureToolScopeBotPresetsOnReady(input: {
  url: string
  dshHome: string
  root: string
  fetchImpl: typeof fetch
  env?: Readonly<Record<string, string | undefined>>
  log?: (event: string, fields?: Record<string, unknown>) => void
}): Promise<ToolScopeReadyResult> {
  const log = input.log ?? (() => undefined)
  const env = input.env ?? globalThis.process.env
  const paths = toolScopeProfilePaths(input.dshHome)
  const enabled = env.MACROBAY_TOOL_SCOPE !== 'off'
  const empty = (reason: string): ToolScopeReadyResult => ({ updated: 0, cleared: 0, skipped: 0, failed: 0, reason })
  if (enabled) {
    let patch = ''
    try {
      patch = readFileSync(paths.patchFile, 'utf8')
    } catch {
      return empty('patch-unreadable')
    }
    if (!patch.includes(TOOL_SCOPE_BLOCK_BEGIN)) return empty('scope-block-missing')
    if (!existsSync(paths.policyFile)) return empty('policy-missing')
  }
  const state = readToolScopeBotState(input.dshHome)
  if (state === undefined) return empty('state-unavailable')
  const roleMap = buildToolScopeRoleMap({ state, rosterMap: readRosterMap(input.root) })
  const targets: Array<{ botId: string; desired: string; roleId?: string }> = []
  for (const [botId, bot] of Object.entries(state.bots)) {
    const current = typeof bot.agentPreset === 'string' ? bot.agentPreset : ''
    if (!enabled) {
      if (current.startsWith(TOOL_SCOPE_PRESET_PREFIX)) targets.push({ botId, desired: '' })
      continue
    }
    const roleId = roleMap.roleByBotId[botId]
    if (roleId === undefined) continue
    const desired = toolScopePresetIdOf(roleId)
    if (current === desired) continue
    targets.push({ botId, desired, roleId })
  }
  if (targets.length === 0) return { updated: 0, cleared: 0, skipped: Object.keys(state.bots).length, failed: 0 }
  const poster = await createDshBotPost({ url: input.url, fetchImpl: input.fetchImpl })
  if (!poster.ok) {
    log('dsh.tool-scope.presets-failed', { reason: poster.kind })
    return { updated: 0, cleared: 0, skipped: 0, failed: targets.length }
  }
  let updated = 0
  let cleared = 0
  let failed = 0
  for (const target of targets) {
    const response = await poster.post('update-bot', { id: target.botId, agentPreset: target.desired })
    let ok = response !== null && response.status === 200
    if (ok && response !== null) {
      try {
        const body = await response.json() as { ok?: unknown } | null
        if (body !== null && typeof body === 'object' && body.ok === false) ok = false
      } catch {
        // 200 但空体/非 JSON：按成功算（DS Bot 自己的 roster 路径也只认 status）。
      }
    }
    if (!ok) {
      failed += 1
      log('dsh.tool-scope.preset-failed', {
        ...(target.roleId === undefined ? {} : { roleId: target.roleId }),
        status: response?.status ?? null
      })
      continue
    }
    if (target.desired === '') cleared += 1
    else updated += 1
  }
  if (updated > 0 || cleared > 0 || failed > 0) {
    log('dsh.tool-scope.presets', { updated, cleared, failed })
  }
  return { updated, cleared, skipped: 0, failed }
}

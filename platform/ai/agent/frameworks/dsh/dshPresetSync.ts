import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { PresetWriteResult } from './dshPresets.ts'
import { resolveDshConfig } from './dshConfig.ts'
import { capabilitySkillsRootsOf, productSkillsRootOf, sharedSkillsRootOf } from './dshProductSkills.ts'
import { ensureAgentPresets } from './dshPresets.ts'
import { getPlatformLog } from '@platform/desktop/main/composition/platformCore.ts'

/**
 * 预置写盘 + 「正在跑就重启」这一条的唯一实现（用户 2026-12-09）。
 *
 * 背景：`ensureAgentPresets` 原来只在**嵌入进程启动时**被调用，所以 DS Bot 不打开 → 文件永远不重写
 * → 改人设、加技能目录永远不生效（用户原话：大部分时候用户不会主动打开它）。
 *
 * 这里只做判定，不碰文件、不碰进程：写盘由调用方给 `apply`，重启由调用方给 `restart`。
 * 这样三种情形都能用同一条用例钉住：① 文件变了但在跑 → 重启一次并留日志；
 * ② 文件变了但没在跑 → 只写，不重启（下次它起来自然读到新文件）；③ 文件没变 → 不写、不重启。
 */
export type PresetSyncDeps = Readonly<{
  apply: () => PresetWriteResult
  isRunning: () => boolean
  restart: () => void
  log: (event: string, fields?: Record<string, unknown>) => void
}>

export function syncPresetsWithRestart(deps: PresetSyncDeps): PresetWriteResult {
  const result = deps.apply()
  if (result !== 'written' && result !== 'rewritten') {
    if (result === 'already') deps.log('preset-unchanged')
    else deps.log('presets-skip', { result })
    return result
  }
  if (!deps.isRunning()) {
    // 没在跑：写盘就够了，它下次起来直接读新文件——不为了更新去拉起一个用户没打开的进程。
    deps.log('preset-synced', { result })
    return result
  }
  deps.restart()
  deps.log('preset-updated → restart', { result })
  return result
}

/** 把「写盘 + 需要时重启」绑成 composition 里的那一个调用（模块只做判定，不碰进程与文件）。 */
export function createPresetSync(input: Readonly<{
  ensure: () => PresetWriteResult
  isRunning: () => boolean
  restart: () => void
  log: (event: string, fields?: Record<string, unknown>) => void
}>): () => PresetWriteResult {
  return () => syncPresetsWithRestart({
    apply: input.ensure,
    isRunning: input.isRunning,
    restart: input.restart,
    log: input.log
  })
}

/** 启动期写盘：只写、不重启、不拉起任何进程（嵌入端这时通常还没起）。 */
export function syncPresetsAtStartup(input: Readonly<{
  ensure: () => PresetWriteResult
  log: (event: string, fields?: Record<string, unknown>) => void
}>): PresetWriteResult {
  return syncPresetsWithRestart({
    apply: input.ensure,
    isRunning: () => false,
    restart: () => {},
    log: input.log
  })
}


/** 共用写法段：构建期渲染成文件（平台不许 import 产品代码），读不到就返回 undefined。 */
export function readSharedWritingBlock(): string | undefined {
  const fromEnv = globalThis.process.env.MACROBAY_ANALYST_SHARED_WRITING
  if (fromEnv !== undefined && fromEnv.trim().length > 0) return fromEnv
  try {
    const text = readFileSync(join(globalThis.process.cwd(), 'build', 'analyst-shared-writing.txt'), 'utf8')
    return text.trim().length > 0 ? text : undefined
  } catch {
    return undefined
  }
}


/**
 * 应用启动就写一次预置：**不等用户打开嵌入页**（用户 2026-12-09）。
 *
 * 没在跑只写盘（下次它起来自然读到）；已经跑着由调用方的  判断要不要重启。
 */
export function startupPresetSync(input: Readonly<{
  userDataDir: string
  isPackaged: boolean
  resourcesPath: string
  env?: Readonly<Record<string, string | undefined>>
}>): PresetWriteResult {
  const config = resolveDshConfig({
    userDataDir: input.userDataDir,
    isPackaged: input.isPackaged,
    resourcesPath: input.resourcesPath,
    ...(input.env === undefined ? {} : { env: input.env })
  })
  const sharedWriting = readSharedWritingBlock()
  const skillsRoot = productSkillsRootOf(input).skillsRoot
  const sharedSkillsRoot = sharedSkillsRootOf(input).sharedSkillsRoot
  const capabilitySkillsRoots = capabilitySkillsRootsOf(input).capabilitySkillsRoots
  return syncPresetsAtStartup({
    ensure: () => (sharedWriting === undefined
      ? 'skipped: shared-writing-missing'
      : ensureAgentPresets({
          dshHome: join(config.root, 'dsh-home'),
          sharedWritingBlock: sharedWriting,
          ...(skillsRoot === undefined ? {} : { skillsRoot }),
          ...(sharedSkillsRoot === undefined ? {} : { sharedSkillsRoot }),
          ...(capabilitySkillsRoots.length === 0 ? {} : { capabilitySkillsRoots })
        })),
    log: (event, fields) => { getPlatformLog().log('info', `dsh.${event}`, fields ?? {}) }
  })
}

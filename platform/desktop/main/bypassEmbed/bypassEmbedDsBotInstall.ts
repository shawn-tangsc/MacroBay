/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 把安装包里带的 ds-bot 接进旁路 profile。**开关默认关**，关着时一个字节都不写。
 *
 * ## 为什么是「就地引用」而不是「复制进 profile」
 *
 * 复制进 profile 的代价：安装包里一份、profile 里一份，共多占约 67 MB，而且升级时要两份版本对齐——
 * 一旦漏对齐就是「包是新的、profile 里还是旧的」，而界面上看不出来。
 *
 * 就地引用：`<profile>/node_modules/ds-bot` 是指向
 * `<resources>/bypass-dsh/ds-bot/node_modules/ds-bot` 的**符号链接**。版本只有一处
 * （安装包里那个 package.json），所以「包新 profile 旧」在物理上不会发生；判据也就变成一条：
 * **链接解析到的那个 package.json 的 version 必须等于包内要求的版本**。
 *
 * 依赖怎么解析：staging 用嵌套布局（`--install-strategy=nested`），依赖就在包自己的
 * `node_modules/` 下；Node 解析符号链接时按真实路径走，所以照常找得到，不需要再把依赖摊到 profile 里。
 *
 * ## 用户把 .app 拖到「应用程序」（或改名）之后
 *
 * 2026-12-05 实测：链接会**悬空**，破解法是「每次启动重连」——本模块在开关打开时每次启动都跑一遍，
 * 发现链接解析不到、或解析到的不是当前包位置，就重连到当前位置（幂等，位置没变时不动它）。
 *
 * 为什么不用**相对**链接：这条链接跨两个根——profile 在 `~/Library/Application Support/…`，
 * 包在 `.app/Contents/Resources/…`。相对写法是 `../../../../Applications/…` 这种，仍然钉死
 * 「机器上那个绝对位置」；实测把 app 改名后，相对链接一样 `resolves: false`。
 * 只有一种情况相对链接才有意义：链接与被指向的目录在同一个整体里一起移动——这里不是。
 * 另一个选择是复制进 profile（66 MB，位置无关），代价与「两份版本要对齐」见文件头。
 *
 * ## 边界
 *
 * - 包内那份不存在（开发期没 stage）⇒ 具名失败 `bundle-missing`，不写任何东西，页面照常起。
 * - profile 里已经有一份**真的目录**（用户用插件管理器装过）：**不覆盖**。版本一致就报 already；
 *   不一致报 `version-mismatch` 并点名两边版本——那正是「包新 profile 旧」要报出来的那件事。
 * - 写失败具名返回，不影响启动。
 */

import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, symlinkSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

/** 安装包里 ds-bot 的落点（相对 resources）。 */
export const DS_BOT_BUNDLE_RELATIVE = join('bypass-dsh', 'ds-bot', 'node_modules', 'ds-bot')

export function dsBotBundlePath(resourcesPath: string): string {
  return join(resourcesPath, DS_BOT_BUNDLE_RELATIVE)
}

/** 读一个包目录的版本；读不到返回 null（不抛）。 */
export function readPackageVersion(packageDir: string): string | null {
  try {
    const parsed = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as { version?: unknown }
    return typeof parsed.version === 'string' ? parsed.version : null
  } catch {
    return null
  }
}

export type DsBotInstallResult = 'installed' | 'already' | `skipped: ${string}` | `failed: ${string}`

/**
 * 把包内的 ds-bot 链接进 profile。**只在开关打开时动**。
 *
 * @param profileDir 旁路的 profile 目录（`<DSH_HOME>/profiles/web`）。
 * @param packageDir 安装包里那份 ds-bot 的包目录。
 */
export function installDsBotBundle(input: {
  profileDir: string
  packageDir: string
  enabled: boolean
}): DsBotInstallResult {
  if (!input.enabled) return 'skipped: disabled'

  const bundledVersion = readPackageVersion(input.packageDir)
  if (bundledVersion === null) return `failed: bundle-missing: ${input.packageDir}`

  const nodeModules = join(input.profileDir, 'node_modules')
  const target = join(nodeModules, 'ds-bot')

  let existing: ReturnType<typeof lstatSync> | null = null
  try {
    existing = lstatSync(target)
  } catch {
    existing = null
  }

  try {
    mkdirSync(nodeModules, { recursive: true })
  } catch (error) {
    return `failed: node-modules ${error instanceof Error ? error.message : String(error)}`
  }

  if (existing !== null) {
    if (existing.isSymbolicLink()) {
      let resolved: string
      try {
        resolved = realpathSync(target)
      } catch {
        resolved = ''
      }
      if (resolved === realpathSync(input.packageDir) && readPackageVersion(resolved) === bundledVersion) {
        return 'already'
      }
      // 链接指向别处（例如换了安装位置）：重连到包内这一份。
      try {
        unlinkSync(target)
      } catch (error) {
        return `failed: relink ${error instanceof Error ? error.message : String(error)}`
      }
    } else {
      // 用户自己装过一份（真的目录）：不覆盖，只报事实。
      const installed = readPackageVersion(target)
      if (installed === bundledVersion) return 'already'
      return `failed: version-mismatch: bundle=${bundledVersion} profile=${installed ?? 'unknown'}`
    }
  }

  try {
    symlinkSync(realpathSync(input.packageDir), target, 'dir')
  } catch (error) {
    return `failed: link ${error instanceof Error ? error.message : String(error)}`
  }

  // 读回校验：链接解析得到、版本就是包内那一版。
  try {
    const resolved = realpathSync(target)
    const version = readPackageVersion(resolved)
    return version === bundledVersion ? 'installed' : `failed: read-back version=${version ?? 'unknown'}`
  } catch (error) {
    return `failed: read-back ${error instanceof Error ? error.message : String(error)}`
  }
}

/** profile 里那份 ds-bot 的版本（没有就 null）——「包新 profile 旧」的判据就靠它。 */
export function installedDsBotVersion(profileDir: string): string | null {
  try {
    return readPackageVersion(realpathSync(join(profileDir, 'node_modules', 'ds-bot')))
  } catch {
    return null
  }
}

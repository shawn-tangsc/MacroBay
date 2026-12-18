/**
 * 三层边界守卫的**共用扫描层**：两条守卫（`productBoundary.test.ts`、`dataLayerBoundary.test.ts`）
 * 必须以同一套解析判违规。各写一份的结果是同一条 import 在一边红、一边绿，而没人知道哪边对。
 *
 * 别名表**从 `tsconfig.json` 的 `paths` 读**，不在这里手写第二份：手写的那份会在别名改完之后
 * 悄悄扫不到东西，而守卫照样「绿」——这是最难被发现的一种假绿。
 *
 * 只做文本/路径解析，不做类型检查：边界守卫要在评审时给人一眼看懂的理由。
 *
 * 产品词门禁的文件级永久豁免（唯一）：本文件就是边界扫描实现，`@products/` 与 `../../products/`
 * 字符串是判据不是依赖，因此不进 `check-product-vocabulary` 的欠账。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { productIds, productSettingsEntries } from '@products/generated/shellRegistry'

/** 仓库根。用本文件位置推，不读 `cwd`：预提交钩子、vitest、tsx 三种入口的 cwd 并不总相同。 */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** 三层的根（`three-layer-topology.md` §2）。 */
export const CAPABILITY_ROOT = 'capabilities'
export const PRODUCT_ROOT = 'products'
export const SHELL_SRC_ROOT = 'apps/desktop-shell/src'

export type ScannedFile = { path: string; source: string }

const SKIP_DIRS = new Set(['node_modules', 'out', 'dist', 'build', 'coverage', '.git'])

/** 仓库相对路径，统一 POSIX 分隔符（报告里要给人看，`\` 与 `/` 混用会让人以为是两条路径）。 */
export function repoPath(absolute: string): string {
  return relative(REPO_ROOT, absolute).split(sep).join('/')
}

/**
 * 目录下的 `.ts` / `.tsx`（含测试）。
 *
 * 目录还不存在时返回空集合——能力层第一笔之前 `capabilities/**` 就是空的，
 * 「没有文件」不是违规；把这种正常状态判成红，守卫第一天就会被关掉。
 */
export function filesUnder(absoluteDir: string, out: string[] = []): string[] {
  let entries: string[]
  try {
    entries = readdirSync(absoluteDir)
  } catch {
    return out
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue
    const absolute = join(absoluteDir, name)
    const stat = statSync(absolute)
    if (stat.isDirectory()) filesUnder(absolute, out)
    else if (/\.(ts|tsx)$/u.test(name)) out.push(absolute)
  }
  return out
}

export function readScanned(files: readonly string[]): ScannedFile[] {
  return files.map((file) => ({ path: repoPath(file), source: readFileSync(file, 'utf8') }))
}

export function isUnder(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`)
}

/**
 * 产品在平台侧的全部合法称呼：id、注册面板 id、面板 id 的产品内短名。
 *
 * id 清单取自生成注册表的 `productIds`，不在这里手写——新增产品时守卫自动覆盖，不用改两份。
 * 生成物里的设置条目今天可能是空数组（产品撤了注册），类型会被推成 `readonly []`；
 * 这里显式写元素类型，只影响类型，不改运行时数据。
 */
export function productTokens(): string[] {
  const tokens = new Set<string>(productIds)
  const entries: readonly { id: string; productId: string }[] = productSettingsEntries
  for (const entry of entries) {
    tokens.add(entry.id)
    if (entry.id.startsWith(`${entry.productId}.`)) tokens.add(entry.id.slice(entry.productId.length + 1))
  }
  return [...tokens]
}

/** 源码里每个 import / export-from / require / 动态 import 的说明符与行号。 */
export function importSpecifiers(source: string): Array<{ line: number; specifier: string }> {
  const found: Array<{ line: number; specifier: string }> = []
  source.split('\n').forEach((line, index) => {
    const patterns = [
      /(?:^|\s)(?:import|export)\b[^'"]*?from\s*['"]([^'"]+)['"]/u,
      /\brequire\(\s*['"]([^'"]+)['"]\s*\)/u,
      /\bimport\(\s*['"]([^'"]+)['"]\s*\)/u
    ]
    for (const pattern of patterns) {
      const match = pattern.exec(line)
      if (match) found.push({ line: index + 1, specifier: match[1]! })
    }
  })
  return found
}

type AliasEntry = { prefix: string; exact: boolean; target: string }

let aliases: AliasEntry[] | undefined

function aliasTable(): AliasEntry[] {
  if (aliases !== undefined) return aliases
  const parsed = JSON.parse(readFileSync(join(REPO_ROOT, 'tsconfig.json'), 'utf8')) as {
    compilerOptions?: { paths?: Record<string, readonly string[]> }
  }
  const table: AliasEntry[] = []
  for (const [key, targets] of Object.entries(parsed.compilerOptions?.paths ?? {})) {
    const target = targets[0]
    if (target === undefined) continue
    table.push(
      key.endsWith('/*')
        ? { prefix: key.slice(0, -1), exact: false, target: target.replace(/\/\*$/u, '') }
        : { prefix: key, exact: true, target }
    )
  }
  // 最长前缀优先：`@products/generated/*` 必须赢过 `@products/*`，否则生成注册表会被当成产品代码。
  aliases = table.sort((a, b) => b.prefix.length - a.prefix.length)
  return aliases
}

/**
 * 说明符 → 仓库相对路径（扩展名保留原样）。仓库外的包返回 `undefined`。
 *
 * 两种写法都要解：别名（`@products/…`、`@capabilities/…`）与相对路径（`../../products/…`）。
 * 只解其中一种，等于给绕过守卫留下一条现成的路。
 */
export function resolveSpecifier(fromPath: string, specifier: string): string | undefined {
  if (specifier.startsWith('.')) {
    const absolute = resolve(REPO_ROOT, dirname(fromPath), specifier)
    return repoPath(absolute).replace(/^\.\//u, '')
  }
  for (const entry of aliasTable()) {
    if (entry.exact) {
      if (specifier === entry.prefix) return entry.target
      continue
    }
    if (specifier.startsWith(entry.prefix)) return `${entry.target}/${specifier.slice(entry.prefix.length)}`
  }
  return undefined
}

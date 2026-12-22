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
 * 产品身份形态扫描（2026-12-22 定）：产品 id 可能是市场词（`crypto`，平台里还有 `node:crypto`、
 * 能力里有 `agentId: 'crypto'`），所以**不按裸词匹配产品 id**，只认「产品身份位置」：
 *
 * 1. 源码/注释出现 `products/<id>`（含 `@products/<id>`；import 本身仍由各守卫的 import 扫描判）；
 * 2. 引号/模板字符串以 `<id>.` 开头（事件/job/setting id 前缀）；
 * 3. `jobDefinitionIdOf('<id>'` / `productNotificationActionKey('<id>'` 这类身份参数；
 * 4. 引号/模板字符串以 `/<id>/` 开头（路由前缀）。
 *
 * 生成设置贡献 id（`productSettingsTokens`）仍按注册表数据逐 token 扫——它们是具体面板 id，
 * 不是市场词。`productBoundary` 与 G2 共用这一份判据，不在两边各写一遍。
 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

export function productSettingsTokens(): string[] {
  const tokens = new Set<string>()
  const entries: readonly { id: string; productId: string }[] = productSettingsEntries
  for (const entry of entries) {
    tokens.add(entry.id)
    if (entry.id.startsWith(`${entry.productId}.`)) tokens.add(entry.id.slice(entry.productId.length + 1))
  }
  return [...tokens]
}

/** 当前装在生成注册表里的产品 id（守卫从这里取，不手写一份）。 */
export function productIdentityIds(): readonly string[] {
  return productIds
}

/**
 * 去掉行注释与块注释（保留字符串里的 `//`，例如 URL）。身份前缀/路由/参数只认代码里的字符串字面量；
 * 注释里的 `` `crypto.randomUUID()` `` 是说明文字，不是产品身份。路径形态仍扫含注释的原文。
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/(^|[^:])\/\/.*$/gmu, '$1')
}

/** 产品 id 在源码里作为「身份」出现的形态；裸词（`crypto`、`node:crypto`）不在其中。 */
function productIdentityPatterns(productId: string): ReadonlyArray<{ kind: string; pattern: RegExp; codeOnly?: boolean }> {
  const id = escapeRegExp(productId)
  return [
    {
      kind: 'product path',
      pattern: new RegExp(`(?:^|[^\\w-])products/${id}(?=$|[/\\s'"\`),;\\]]|[^\\w-])`, 'u')
    },
    { kind: 'id prefix', pattern: new RegExp(`['"\`]${id}\\.`, 'u'), codeOnly: true },
    {
      kind: 'identity argument',
      pattern: new RegExp(`\\b(?:jobDefinitionIdOf|productNotificationActionKey)\\(\\s*(['"\`])${id}\\1`, 'u'),
      codeOnly: true
    },
    { kind: 'route prefix', pattern: new RegExp(`['"\`]/${id}/`, 'u'), codeOnly: true }
  ]
}

export function productIdentityViolations(
  files: readonly ScannedFile[],
  productIds_: readonly string[],
  settingsTokens: readonly string[] = productSettingsTokens()
): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    const code = stripComments(source)
    for (const productId of productIds_) {
      for (const { kind, pattern, codeOnly } of productIdentityPatterns(productId)) {
        if (pattern.test(codeOnly === true ? code : source)) {
          offenders.push(`${path} names the product identity "${productId}" (${kind})`)
        }
      }
    }
    for (const token of settingsTokens) {
      const pattern = new RegExp(`(^|[^\\w-])${escapeRegExp(token)}([^\\w-]|$)`, 'u')
      if (pattern.test(source)) offenders.push(`${path} names the product settings token "${token}"`)
    }
  }
  return offenders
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

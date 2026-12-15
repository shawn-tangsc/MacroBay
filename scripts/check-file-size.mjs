#!/usr/bin/env node
/**
 * 文件体积门禁：只减不增。
 *
 * 两条规则，缺一不可：
 *   1. 新增文件不得超过 500 行（含）——不是「建议」，是失败；
 *   2. 基线里已有的文件，行数不得增加——超长文件只能被拆小，不能被写大。
 *
 * 基线是 `scripts/file-size-baseline.json`，只减不增。要增加某个基线文件的行数，
 * 唯一正当做法是**先抽离再补功能**；确实无法抽离时，改基线必须出现在同一个提交里，
 * 让评审看得见「这个文件又长了一点」。
 *
 * 扫描范围与非测试、非 i18n 的源码一致；数据型注册表本来就允许更长，但它们已经在基线里，
 * 同样只减不增。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, relative, resolve, sep } from 'node:path'

const ROOT = resolve(process.cwd())
const BASELINE_PATH = process.env.FILE_SIZE_BASELINE
  ? resolve(process.env.FILE_SIZE_BASELINE)
  : join(ROOT, 'scripts', 'file-size-baseline.json')
// `data-capabilities` 是第三层的根（2026-12-15 补）：能力层的文件同样不许越过 500 行。
const SCAN_ROOTS = ['platform', 'products', 'apps/desktop-shell/src', 'data-capabilities']
const LIMIT = 500
/** 路径模式（预检钩子）：存在即只验列出的文件，不存在则全量扫描。 */
const PATHS_ENV = process.env.FILE_SIZE_PATHS

let baseline
try {
  baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
} catch (error) {
  // 钩子里读不到基线是「这一次没检查」，不是违规：报 3，由调用方明确说出来并放行。
  // 全量门禁里同样读不到是真错，照旧抛出——那是仓库状态坏了，不该静默。
  if (PATHS_ENV !== undefined) {
    console.error(`文件体积门禁：基线读不到（${BASELINE_PATH}），本次没有检查。`)
    process.exit(3)
  }
  throw error
}

function isSource(name) {
  return (name.endsWith('.ts') || name.endsWith('.tsx')) &&
    !name.includes('.test.') && !name.includes('.spec.')
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) { walk(full, out); continue }
    if (!isSource(entry)) continue
    out.push(full)
  }
  return out
}

function countLines(path) {
  const content = readFileSync(path, 'utf8')
  return content.split('\n').length - (content.endsWith('\n') ? 1 : 0)
}

/**
 * 一条规则，两个入口：`failures.push` 的地方**只能**在这里。
 *
 * 全量扫描与钩子的「只验本笔文件」必须判同一件事——两处各写一份阈值，早晚会分叉，
 * 而分叉的表现是「全量绿、钩子红」（或反过来），两边都没人信。
 */
function violation(rel, lines) {
  const known = baseline[rel]
  if (known === undefined) {
    return lines > LIMIT ? `${rel}: ${lines} 行 —— 新文件不得超过 ${LIMIT} 行` : undefined
  }
  return lines > known ? `${rel}: ${known} → ${lines} 行 —— 基线文件只能变小；先抽离，不要加长` : undefined
}

/** 扫描范围：与全量门禁的 `SCAN_ROOTS` / `isSource` / i18n 排除完全一致。 */
function inScanScope(rel) {
  if (rel.includes('/i18n/')) return false
  if (!isSource(basename(rel))) return false
  return SCAN_ROOTS.some((root) => rel === root || rel.startsWith(`${root}/`))
}

/**
 * 路径模式：只验 `FILE_SIZE_PATHS` 里列出的文件（预检钩子用）。
 *
 * 为什么是环境变量而不是另一个函数：钩子与全量门禁跑的是**同一个脚本、同一份基线、同一条规则**。
 * 换一个脚本或复制一份规则，就多了一处会过期的东西——这个仓已经因为「同一件事两处描述」返工过。
 */
if (PATHS_ENV !== undefined) {
  const requested = [...new Set(
    PATHS_ENV.split('\n').map((path) => path.trim().replace(/\\/gu, '/').replace(/^\.\//u, '')).filter((path) => path !== '')
  )]
  const candidates = requested
    .filter((rel) => inScanScope(rel))
    .filter((rel) => {
      const full = join(ROOT, rel)
      return existsSync(full) && statSync(full).isFile()
    })
  const pathsFailures = candidates
    .map((rel) => violation(rel, countLines(join(ROOT, rel))))
    .filter((failure) => failure !== undefined)

  if (pathsFailures.length > 0) {
    console.error('文件体积门禁未通过（本次提交的文件，只减不增）：')
    for (const failure of pathsFailures) console.error(`  - ${failure}`)
    console.error('\n处理方式：抽离出一个聚焦模块；若确实必须增长，在同一提交里更新 scripts/file-size-baseline.json，让评审看见。')
    process.exit(1)
  }
  console.log(
    candidates.length === 0
      ? '文件体积门禁：本次没有受检的源码文件。'
      : `文件体积门禁通过：本次 ${candidates.length} 个源码文件未增长、未超限。`
  )
  process.exit(0)
}

const failures = []

for (const root of SCAN_ROOTS) {
  for (const file of walk(join(ROOT, root))) {
    // 基线键一律是正斜杠：Windows 的 relative() 给出反斜杠，直接查表会把每个基线文件
    // 都当成「新文件超过 500 行」，本地跑一次就红一片（CI 是 Linux，看不出来）。
    const rel = relative(ROOT, file).split(sep).join('/')
    if (!inScanScope(rel)) continue
    const failure = violation(rel, countLines(file))
    if (failure !== undefined) failures.push(failure)
  }
}

if (failures.length > 0) {
  console.error('文件体积门禁未通过（只减不增）：')
  for (const failure of failures) console.error(`  - ${failure}`)
  console.error('\n处理方式：抽离出一个聚焦模块；若确实必须增长，在同一提交里更新 scripts/file-size-baseline.json，让评审看见。')
  process.exit(1)
}

const oversizeKnown = Object.values(baseline).filter((n) => n > LIMIT).length
console.log(`文件体积门禁通过：${oversizeKnown} 个已登记的超长文件，本批均未增长；新增文件均不超过 ${LIMIT} 行。`)

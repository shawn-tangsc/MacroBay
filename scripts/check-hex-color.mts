#!/usr/bin/env tsx
/**
 * 前景色字面量门禁：`color: #hex` 不许在基线之外新增。
 *
 * 与 `check-danger-color` 同一套机制（基线只减不增、双向集合），只是换了一种写法：
 * 门禁只覆盖一种写法时，另一种写法就是静默通道——`#dc2626` 就是这么躲过 `--danger` 门禁的。
 *
 * **它同时管第二件事：遮罩色。** `background: rgb(0 0 0 / 45%)` 与 `rgba(0, 0, 0, 0.45)` 一声不响
 * 地躲过了 `--scrim`（`check:danger-color` 只认 `color`，这条门禁原先只认 `#hex`），于是「遮罩只有一个
 * 值」这件事根本没有判据。这条规则**零容忍、不留基线**：全仓正确状态是 0 处，加一条基线条目就等于
 * 给第二个遮罩色发许可。
 *
 * **范围**：`apps` / `platform` / `products` / `capabilities` 下全部 `.css`，排除导出件。
 * 导出件（`dailyBriefingShareCard.css`）是导出成 PNG 的纸面配色，按设计必须与主题解耦，
 * 不是待修项；把它算进基线，等于让一半条目永远减不掉。将来出现第二个导出件，加一行白名单即可。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

import {
  compareWithBaseline,
  formatViolations,
  scanBlackAlphaBackground,
  scanHexColorLiteral,
  type DangerColorUse
} from '../tools/danger-color-guard/dangerColorGuard'
import { GATE_SCAN_ROOTS } from './gate-scan-roots.mts'

const ROOT = resolve(process.cwd())
const BASELINE_PATH = join(ROOT, 'scripts', 'hex-color-baseline.json')
const SCAN_ROOTS = GATE_SCAN_ROOTS['check-hex-color']
const EXCLUDED_FILES = new Set(['products/market-intelligence/desktop/pages/intelligence/dailyBriefingShareCard.css'])

function collectCssFiles(directory: string, out: string[]): void {
  for (const name of readdirSync(directory)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const full = join(directory, name)
    const stat = statSync(full)
    if (stat.isDirectory()) collectCssFiles(full, out)
    else if (name.endsWith('.css')) out.push(full)
  }
}

const files: string[] = []
for (const root of SCAN_ROOTS) {
  try {
    collectCssFiles(join(ROOT, root), files)
  } catch {
    // 根不存在时跳过，不让门禁因为少一个目录崩掉。
  }
}

const uses: DangerColorUse[] = []
const masks: DangerColorUse[] = []
for (const file of files) {
  // 基线键一律正斜杠：Windows 的 relative() 给反斜杠，直接查表会把每个基线文件当成新违规。
  const path = relative(ROOT, file).split(sep).join('/')
  if (EXCLUDED_FILES.has(path)) continue
  const css = readFileSync(file, 'utf8')
  uses.push(...scanHexColorLiteral(css, path))
  // 导出件在上面就被跳过了：它的纸面配色按设计脱离主题，遮罩同理。
  masks.push(...scanBlackAlphaBackground(css, path))
}

const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as Record<string, number>
const violations = compareWithBaseline(uses, baseline)

if (violations.length > 0) {
  console.error('前景色字面量门禁未通过（基线只减不增）：')
  console.error(formatViolations(violations))
  process.exit(1)
}

if (masks.length > 0) {
  console.error('遮罩色门禁未通过：遮罩必须读 `var(--scrim)`（与 antd 的 `colorBgMask` 是同一个值），不许裸写半透明黑。')
  for (const use of masks) console.error(`  ${use.file}:${use.line}  ${use.selector}  →  ${use.value}`)
  process.exit(1)
}

console.log(`前景色字面量门禁通过：${files.length - EXCLUDED_FILES.size} 个 CSS 文件，${uses.length} 处 color: #hex，与基线一致。`)
console.log(`遮罩色门禁通过：裸写半透明黑的 background 0 处（遮罩只走 var(--scrim)）。`)

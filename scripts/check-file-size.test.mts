import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, describe, expect, it } from 'vitest'

/**
 * 通过行的**读感**是用户点名的行为：门禁通过时不许写「N 个基线文件中 M 个超过 500 行」——
 * 那是把登记情况当成红灯播报。这条用例钉两件事：
 * - 通过行只有一个数字（已登记的超长文件数），句子读起来是「通过」；
 * - 那个数字**从基线算**，不是写死的 37（换一份基线就跟着变）。
 *
 * 判绿判红的条件不在这里，也不许因为改文案被动过。
 */
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-file-size.mjs')

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fixture(files: Record<string, number>, baseline: Record<string, number>): string {
  const root = mkdtempSync(join(tmpdir(), 'file-size-gate-'))
  dirs.push(root)
  for (const name of ['platform', 'products', 'apps/desktop-shell/src', 'data-capabilities']) {
    mkdirSync(join(root, name), { recursive: true })
  }
  for (const [path, lines] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), 'x\n'.repeat(lines))
  }
  writeFileSync(join(root, 'baseline.json'), JSON.stringify(baseline))
  return root
}

function run(root: string): string {
  return execFileSync(process.execPath, [SCRIPT], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, FILE_SIZE_BASELINE: join(root, 'baseline.json') }
  })
}

describe('file-size gate pass line', () => {
  it('reads as a pass: one number for the registered oversize files, no "M of N exceed" phrasing', () => {
    const root = fixture(
      { 'platform/long-a.ts': 640, 'platform/long-b.ts': 900, 'platform/small.ts': 20 },
      { 'platform/long-a.ts': 640, 'platform/long-b.ts': 900, 'platform/small.ts': 20 }
    )

    const stdout = run(root)

    expect(stdout).toBe('文件体积门禁通过：2 个已登记的超长文件，本批均未增长；新增文件均不超过 500 行。\n')
    expect(stdout).not.toContain('个基线文件中')
  })

  it('takes the number from the baseline, so a different baseline prints a different number', () => {
    const root = fixture(
      { 'platform/a.ts': 501, 'platform/b.ts': 700, 'platform/c.ts': 1200 },
      { 'platform/a.ts': 501, 'platform/b.ts': 700, 'platform/c.ts': 1200 }
    )

    expect(run(root)).toBe(
      '文件体积门禁通过：3 个已登记的超长文件，本批均未增长；新增文件均不超过 500 行。\n'
    )
  })
})

/**
 * 路径模式：`FILE_SIZE_PATHS` 只验「本笔提交涉及的文件」（预检钩子用它）。
 *
 * 为什么钉这几条：钩子最怕两件事——**替别人背锅**（树里别人超基线的文件把本笔拦下）和
 * **规则漂移**（钩子里另写一套阈值，两处早晚不一致）。所以判据是：
 *  - 只验列出来的路径，没列出的超基线文件必须**看不见**；
 *  - 判定与全量门禁同一份规则与同一份基线（这些用例跑的就是同一个脚本）；
 *  - 范围过滤照旧：i18n、测试文件、扫描根之外的文件都不进。
 */
function runPaths(root: string, paths: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [SCRIPT], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      FILE_SIZE_BASELINE: join(root, 'baseline.json'),
      FILE_SIZE_PATHS: paths.join('\n')
    }
  })
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

describe('file-size gate, paths mode (pre-commit)', () => {
  it('checks only the listed paths: another file over its baseline in the same tree is invisible', () => {
    const root = fixture(
      // 这个文件超基线 100 行，但**不在本笔**里：全量模式会红，路径模式必须看不见。
      { 'platform/other.ts': 700, 'platform/mine.ts': 120 },
      { 'platform/other.ts': 600, 'platform/mine.ts': 120 }
    )

    const result = runPaths(root, ['platform/mine.ts'])

    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout).toBe('文件体积门禁通过：本次 1 个源码文件未增长、未超限。\n')
  })

  it('names the file and both numbers when a baseline file grows by one line', () => {
    const root = fixture(
      { 'platform/long.ts': 641 },
      { 'platform/long.ts': 640 }
    )

    const result = runPaths(root, ['platform/long.ts'])

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('platform/long.ts: 640 → 641 行')
  })

  it('keeps the new-file limit at 500: 501 fails, 500 passes', () => {
    const red = fixture({ 'products/new.ts': 501 }, {})
    expect(runPaths(red, ['products/new.ts']).status).toBe(1)
    expect(runPaths(red, ['products/new.ts']).stderr).toContain('新文件不得超过 500 行')

    const green = fixture({ 'products/new.ts': 500 }, {})
    const result = runPaths(green, ['products/new.ts'])
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('本次 1 个源码文件')
  })

  it('skips paths the full gate also skips: i18n, tests, outside the scanned roots, and missing files', () => {
    const root = fixture(
      {
        'products/x/i18n/big.ts': 900,
        'platform/big.test.ts': 900,
        'scripts/big.ts': 900,
        'platform/small.ts': 10
      },
      {}
    )

    const result = runPaths(root, ['products/x/i18n/big.ts', 'platform/big.test.ts', 'scripts/big.ts', 'platform/gone.ts', 'platform/small.ts'])

    expect(result.status).toBe(0)
    expect(result.stdout).toBe('文件体积门禁通过：本次 1 个源码文件未增长、未超限。\n')
  })

  it('says nothing was checked when no listed path is a scanned source file', () => {
    const root = fixture({ 'platform/small.ts': 10 }, {})
    const result = runPaths(root, ['scripts/whatever.md', 'platform/small.test.ts'])

    expect(result.status).toBe(0)
    expect(result.stdout).toBe('文件体积门禁：本次没有受检的源码文件。\n')
  })
})

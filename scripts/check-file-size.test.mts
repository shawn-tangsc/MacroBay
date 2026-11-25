import { execFileSync } from 'node:child_process'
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
  for (const name of ['platform', 'products', 'apps/desktop-shell/src']) {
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

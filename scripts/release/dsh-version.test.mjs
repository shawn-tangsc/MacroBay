import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  assertNodeAcceptsEngines,
  nextSteps,
  parseUpdateArgs,
  readPinnedDshVersion,
  replacePinnedDshVersion
} from './dsh-version.mjs'
import { DSH_PINNED_VERSION, NODE_RUNTIME_VERSION } from './bypass-dsh-layout.mjs'

/**
 * 升级入口的判据。每条对应一种「看起来升级完了、装出来却不对」：
 *  - 改到别的一行 / 文件里长出两个真源（改哪行都是猜）；
 *  - 传了 `latest`（同一 tag 两次构建两版，0.5.1 之前就是这样）；
 *  - dsh 新版本要求更高的 Node，而随包 Node 没升（装得上、跑不起来）。
 */

const SAMPLE = `#!/usr/bin/env node
export const DSH_PINNED_VERSION = '0.3.0-rc.2'

export function resolveDshVersion() {}
`

describe('钉住版本的读写', () => {
  it('读得出当前值', () => {
    expect(readPinnedDshVersion(SAMPLE)).toBe('0.3.0-rc.2')
  })

  it('只改那一行，别的字节不动', () => {
    const updated = replacePinnedDshVersion(SAMPLE, '0.4.0')
    expect(updated).toContain("export const DSH_PINNED_VERSION = '0.4.0'")
    expect(updated).not.toContain("'0.3.0-rc.2'")
    expect(updated.replace("'0.4.0'", "'0.3.0-rc.2'")).toBe(SAMPLE)
  })

  it('找不到那一行就拒绝盲改', () => {
    expect(() => replacePinnedDshVersion('# 没有常量\n', '0.4.0')).toThrow(/找不到 DSH_PINNED_VERSION/u)
  })

  it('同一常量出现两次就拒绝（版本真源必须只有一个）', () => {
    const twice = `${SAMPLE}\nexport const DSH_PINNED_VERSION = '0.2.0'\n`
    expect(() => replacePinnedDshVersion(twice, '0.4.0')).toThrow(/出现了 2 次/u)
  })

  it('仓库里真实的那个常量认得出来，与导出值一致', () => {
    const source = readFileSync(join(process.cwd(), 'scripts/release/bypass-dsh-layout.mjs'), 'utf8')
    expect(readPinnedDshVersion(source)).toBe(DSH_PINNED_VERSION)
  })
})

describe('命令参数', () => {
  it('只要精确版本', () => {
    expect(parseUpdateArgs(['--to', '0.3.1'])).toMatchObject({ to: '0.3.1', engines: null, dryRun: false })
    expect(parseUpdateArgs(['--to', '0.3.0-rc.2']).to).toBe('0.3.0-rc.2')
  })

  it('缺 --to、给 latest、给区间、给分支都拒绝', () => {
    expect(() => parseUpdateArgs([])).toThrow(/缺 --to/u)
    expect(() => parseUpdateArgs(['--to', 'latest'])).toThrow(/精确版本/u)
    expect(() => parseUpdateArgs(['--to', '^0.3.1'])).toThrow(/精确版本/u)
    expect(() => parseUpdateArgs(['--to', 'main'])).toThrow(/精确版本/u)
  })

  it('--engines 与 --dry-run 可带', () => {
    expect(parseUpdateArgs(['--to', '0.4.0', '--engines', '>=24.9', '--dry-run'])).toMatchObject({
      to: '0.4.0',
      engines: '>=24.9',
      dryRun: true
    })
  })
})

describe('随包 Node 够不够', () => {
  it('满足 dsh 现声明的区间就放行', () => {
    expect(assertNodeAcceptsEngines('^24.22.3 || >=26.13.1', NODE_RUNTIME_VERSION)).toBe(NODE_RUNTIME_VERSION)
  })

  it('不满足时点名要升 NODE_RUNTIME_VERSION，而不是静默通过', () => {
    // 24.17.0 就是观潮 Electron 内置的那份，实测被 dsh 拒过。
    expect(() => assertNodeAcceptsEngines('^24.22.3 || >=26.13.1', '24.17.0')).toThrow(/NODE_RUNTIME_VERSION/u)
  })

  it('engines 写法认不出来也要红（先改判定器，再来升级）', () => {
    expect(() => assertNodeAcceptsEngines('~24.22.0', NODE_RUNTIME_VERSION)).toThrow(/satisfiesEngine|engines/u)
  })
})

describe('下一步命令', () => {
  it('打印 stage 与打包命令，且带上目标版本', () => {
    const steps = nextSteps({ version: '0.4.0' }).join('\n')
    expect(steps).toContain('pnpm stage:bypass-dsh:darwin-arm64')
    expect(steps).toContain('0.4.0')
    expect(steps).toContain('electron-builder')
  })
})

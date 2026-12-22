import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 下载下来的包不能报「已损坏」。
 *
 * 2026-12-16 用户从 Release 页下载 arm64 dmg，双击 dmg 里的 app 得到「MacroBay 已损坏，无法打开。
 * 你应该推出磁盘映像」。原因不是下载坏了：`mac.identity: null` 让 electron-builder 完全跳过签名，
 * 包里只有一个 Electron 自带的 **linker-signed** ad-hoc 签名、没有资源封印，
 * `codesign --verify --deep --strict` 报 `code has no resources but signature indicates they must be present`
 * —— quarantine 之后 Gatekeeper 把这当成「包损坏」，连「右键→打开」都不给。
 *
 * 修法：打包后（**生成 dmg 之前**）对整个 `MacroBay.app` 做一次 ad-hoc 签名并当场验证，
 * 走 electron-builder 的 `afterPack` 钩子。这样可以右键→打开（仍然提示「无法验证开发者」，
 * 那是没证书、没公证的代价，要彻底消除得买 Apple Developer 证书并公证）。
 */

const REPO = process.cwd()
const require = createRequire(import.meta.url)
const hook = require('./after-pack-adhoc-sign.cjs')
const YML = readFileSync(join(REPO, 'electron-builder.yml'), 'utf8')

describe('打包后 ad-hoc 签名', () => {
  it('electron-builder 配置挂上了这个 afterPack 钩子，且文件存在', () => {
    expect(YML, 'electron-builder.yml 没有挂 afterPack 钩子：dmg 里的 app 不会被签名').toMatch(
      /^afterPack: scripts\/release\/after-pack-adhoc-sign\.cjs\s*$/mu
    )
    expect(existsSync(join(REPO, 'scripts/release/after-pack-adhoc-sign.cjs'))).toBe(true)
  })

  it('只对 macOS 签名（Windows/Linux 的包不该跑 codesign）', () => {
    expect(hook.isDarwinPack({ electronPlatformName: 'darwin' })).toBe(true)
    expect(hook.isDarwinPack({ electronPlatformName: 'win32' })).toBe(false)
    expect(hook.isDarwinPack({ electronPlatformName: 'linux' })).toBe(false)
  })

  it('配了 Developer ID 就跳过——ad-hoc 会把真签名覆盖成 `-`', () => {
    const pack = (identity) => ({ electronPlatformName: 'darwin', packager: { platformSpecificBuildOptions: { identity } } })
    expect(hook.shouldAdHocSign(pack(null))).toBe(true)
    expect(hook.shouldAdHocSign(pack(undefined))).toBe(true)
    expect(hook.shouldAdHocSign(pack('Developer ID Application: Example (TEAM123)'))).toBe(false)
  })

  it('先签再验：--force --deep --sign - ，然后 --verify --deep --strict', () => {
    const appPath = '/tmp/MacroBay-dir/MacroBay.app'
    const commands = hook.adHocSignCommands(appPath)
    expect(commands).toHaveLength(2)

    const [sign, verify] = commands
    expect(sign.command).toBe('codesign')
    expect(sign.args).toEqual(expect.arrayContaining(['--force', '--deep', '--sign', '-', appPath]))
    // 带时间戳的签名需要证书；ad-hoc 必须显式关掉，否则 codesign 会报错。
    expect(sign.args).toContain('--timestamp=none')

    expect(verify.command).toBe('codesign')
    expect(verify.args).toEqual(expect.arrayContaining(['--verify', '--deep', '--strict', appPath]))
  })

  it('app 路径按 productFilename 算，不写死', () => {
    expect(hook.appBundlePathFor({ appOutDir: '/tmp/out', packager: { appInfo: { productFilename: 'MacroBay' } } })).toBe(
      '/tmp/out/MacroBay.app'
    )
  })
})

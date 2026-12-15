import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  dsBotBundlePath,
  installDsBotBundle,
  installedDsBotVersion,
  readPackageVersion
} from './bypassEmbedDsBotInstall.ts'

const roots: string[] = []
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  roots.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** 造一份「安装包里那份 ds-bot」：带 package.json 与嵌套依赖目录。 */
function fakeBundle(version = '0.4.3'): string {
  const dir = tempDir('mb-dsbot-bundle-')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'ds-bot', version }), 'utf8')
  mkdirSync(join(dir, 'node_modules', 'ws'), { recursive: true })
  writeFileSync(join(dir, 'LICENSE'), 'Apache-2.0', 'utf8')
  return dir
}

describe('ds-bot 就地引用：默认关着时什么都不写', () => {
  it('disabled → skipped，profile 里不出现 node_modules', () => {
    const profileDir = tempDir('mb-profile-')
    const packageDir = fakeBundle()
    expect(installDsBotBundle({ profileDir, packageDir, enabled: false })).toBe('skipped: disabled')
    expect(existsSync(join(profileDir, 'node_modules'))).toBe(false)
  })
})

describe('ds-bot 就地引用：包内那份不在就具名失败', () => {
  it('没有 package.json → failed: bundle-missing', () => {
    const profileDir = tempDir('mb-profile-')
    const empty = tempDir('mb-empty-')
    const result = installDsBotBundle({ profileDir, packageDir: empty, enabled: true })
    expect(result).toBe(`failed: bundle-missing: ${empty}`)
    expect(existsSync(join(profileDir, 'node_modules'))).toBe(false)
  })
})

describe('ds-bot 就地引用：链接进 profile，版本只有一处', () => {
  it('第一次 → installed；链接解析到的 package.json 就是包里那份', () => {
    const profileDir = tempDir('mb-profile-')
    const packageDir = fakeBundle('0.4.3')
    expect(installDsBotBundle({ profileDir, packageDir, enabled: true })).toBe('installed')

    const target = join(profileDir, 'node_modules', 'ds-bot')
    expect(lstatSync(target).isSymbolicLink()).toBe(true)
    expect(installedDsBotVersion(profileDir)).toBe('0.4.3')
    // 依赖在包内（嵌套布局），所以 profile 里不需要再摊一份
    expect(existsSync(join(target, 'node_modules', 'ws'))).toBe(true)
  })

  it('第二次 → already，链接不变', () => {
    const profileDir = tempDir('mb-profile-')
    const packageDir = fakeBundle()
    installDsBotBundle({ profileDir, packageDir, enabled: true })
    expect(installDsBotBundle({ profileDir, packageDir, enabled: true })).toBe('already')
  })

  it('链接指向别处（例如换了安装位置）→ 重连到包里这份', () => {
    const profileDir = tempDir('mb-profile-')
    const firstBundle = fakeBundle('0.4.3')
    const secondBundle = fakeBundle('0.4.3')
    installDsBotBundle({ profileDir, packageDir: firstBundle, enabled: true })
    // 指向别处 → 重连到包里这份（不是 already，因为链接目标换了）
    expect(installDsBotBundle({ profileDir, packageDir: secondBundle, enabled: true })).toBe('installed')
    expect(installDsBotBundle({ profileDir, packageDir: secondBundle, enabled: true })).toBe('already')
  })
})

describe('ds-bot 就地引用：安装包被移动/改名后要能自愈', () => {
  it('链接悬空（包被挪走）→ 下一次安装重连到当前位置', () => {
    const profileDir = tempDir('mb-profile-')
    const packageDir = fakeBundle('0.4.3')
    installDsBotBundle({ profileDir, packageDir, enabled: true })

    // 模拟用户把整个 .app 挪走：原路径消失，链接就悬空了。
    const moved = `${packageDir}-moved`
    renameSync(packageDir, moved)
    roots.push(moved)
    // 链接本身还在（悬空），但解析不到东西了
    expect(lstatSync(join(profileDir, 'node_modules', 'ds-bot')).isSymbolicLink()).toBe(true)
    expect(installedDsBotVersion(profileDir)).toBeNull()

    expect(installDsBotBundle({ profileDir, packageDir: moved, enabled: true })).toBe('installed')
    expect(installedDsBotVersion(profileDir)).toBe('0.4.3')
  })

  it('悬空链接 + 新位置也没有包 → 具名失败，不改坏现有链接', () => {
    const profileDir = tempDir('mb-profile-')
    const packageDir = fakeBundle('0.4.3')
    installDsBotBundle({ profileDir, packageDir, enabled: true })
    renameSync(packageDir, `${packageDir}-gone`)
    roots.push(`${packageDir}-gone`)
    const result = installDsBotBundle({ profileDir, packageDir: '/nonexistent-dsbot', enabled: true })
    expect(result.startsWith('failed: bundle-missing')).toBe(true)
  })
})

describe('ds-bot 就地引用：用户自己装过一份时不覆盖，只报版本差', () => {
  it('真的目录 + 版本一致 → already（不改成链接）', () => {
    const profileDir = tempDir('mb-profile-')
    const installed = join(profileDir, 'node_modules', 'ds-bot')
    mkdirSync(installed, { recursive: true })
    writeFileSync(join(installed, 'package.json'), JSON.stringify({ name: 'ds-bot', version: '0.4.3' }), 'utf8')
    expect(installDsBotBundle({ profileDir, packageDir: fakeBundle('0.4.3'), enabled: true })).toBe('already')
    expect(lstatSync(installed).isSymbolicLink()).toBe(false)
  })

  it('真的目录 + 版本不同 → failed: version-mismatch（点名两边）——「包新 profile 旧」的判据', () => {
    const profileDir = tempDir('mb-profile-')
    const installed = join(profileDir, 'node_modules', 'ds-bot')
    mkdirSync(installed, { recursive: true })
    writeFileSync(join(installed, 'package.json'), JSON.stringify({ name: 'ds-bot', version: '0.4.2' }), 'utf8')
    expect(installDsBotBundle({ profileDir, packageDir: fakeBundle('0.4.3'), enabled: true }))
      .toBe('failed: version-mismatch: bundle=0.4.3 profile=0.4.2')
  })
})

describe('ds-bot 就地引用：路径与版本工具', () => {
  it('打包后的落点就是 extraResources 里那条', () => {
    // 期望值也走 join：Windows 上 `dsBotBundlePath` 给的是反斜杠（2026-12-15 CI 红），写死 `/` 只在 POSIX 成立。
    expect(dsBotBundlePath('/res')).toBe(join('/res', 'bypass-dsh', 'ds-bot', 'node_modules', 'ds-bot'))
  })

  it('读不到版本返回 null（不抛）', () => {
    expect(readPackageVersion(tempDir('mb-noversion-'))).toBeNull()
  })
})

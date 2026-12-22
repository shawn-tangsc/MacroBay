import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 角色头像要**真的进包 / 真的存在**：0.5.1 的安装包里没有 `Contents/Resources/assets/brand`，
 * 装好之后读不到，静默退回图形头像，界面上看不出来，日志里也没有一句。
 *
 * 现在头像分两类：
 *  - 通用层头像（小道童 / 祖师爷 / 根 assets/avatars 的生肖徽记图）：`assets/avatars/<file>`，
 *    由 `electron-builder.yml` 的 `extraResources` 整目录拷到同一相对路径；
 *  - 十二生肖的殿/首页头像：`capabilities/<name>/ui/assets/<animal>.png`，由能力 ui 入口导出，
 *    随渲染层 Vite 打包（不走 extraResources）；产品侧不再保留 `assets/home/*.png` 副本。
 *
 * 这条守卫钉住：运行时引用的相对路径、extraResources 的 from/to、磁盘文件三处一致；
 * 12 个生肖头像都在对应能力包内且产品接线逐包引用；产品侧旧 home 头像目录不回来。
 */

const REPO = process.cwd()
const GENERIC_AVATARS = 'assets/avatars'
const PRODUCT_ASSETS = 'products/crypto/desktop/pages/intelligence/assets'
const PRODUCT_HOME = `${PRODUCT_ASSETS}/home`
/** 平台默认头像表的派生处（根 assets/avatars），不再由产品逐包接线。 */
const PRODUCT_WIRING = 'platform/agent-hall/desktop/agentAvatarDefaults.ts'
const LEGACY_PRODUCT_WIRING = 'products/crypto/desktop/pages/intelligence/agentHallAvatars.ts'
const YML = readFileSync(join(REPO, 'electron-builder.yml'), 'utf8')
const ZODIACS = ['rat', 'ox', 'tiger', 'rabbit', 'dragon', 'snake', 'horse', 'goat', 'monkey', 'rooster', 'dog', 'pig']

/** 扫全仓（平台/产品/壳层/能力）里出现的头像相对路径引用。 */
const SCAN_ROOTS = ['platform', 'apps', 'products', 'capabilities']

function slash(path) {
  return path.split(sep).join('/')
}

function walk(dir, out) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full, out)
    } else if (/\.(?:ts|tsx|mts|mjs)$/u.test(entry.name) && !/\.test\./u.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

function referencedGenericAvatars() {
  const files = new Set()
  const patterns = [
    new RegExp(`${GENERIC_AVATARS}/([A-Za-z0-9._-]+\\.(?:jpe?g|png|webp))`, 'gu'),
    /@avatars\/([A-Za-z0-9._-]+\.(?:jpe?g|png|webp))/gu
  ]
  for (const root of SCAN_ROOTS) {
    if (!existsSync(join(REPO, root))) continue
    for (const file of walk(join(REPO, root), [])) {
      const source = readFileSync(file, 'utf8')
      for (const pattern of patterns) {
        for (const match of source.matchAll(pattern)) {
          files.add(match[0].replace(/^@avatars\//u, `${GENERIC_AVATARS}/`))
        }
      }
    }
  }
  return [...files].sort()
}

function capabilityAvatarModules() {
  const capsDir = join(REPO, 'capabilities')
  const out = []
  for (const capability of readdirSync(capsDir, { withFileTypes: true })) {
    if (!capability.isDirectory()) continue
    const modulePath = join(capsDir, capability.name, 'ui', 'agentAvatar.ts')
    if (!existsSync(modulePath)) continue
    const source = readFileSync(modulePath, 'utf8')
    const importMatch = source.match(/from '\.\/assets\/([A-Za-z0-9._-]+\.(?:png|jpe?g|webp))'/u)
    const idMatch = source.match(/'zodiac-([a-z]+)'/u)
    out.push({
      capability: capability.name,
      modulePath: slash(modulePath),
      source,
      asset: importMatch?.[1],
      zodiac: idMatch?.[1]
    })
  }
  return out.sort((a, b) => a.capability.localeCompare(b.capability))
}

/** `extraResources` 的 from → to 条目。 */
function extraResources() {
  const entries = new Map()
  for (const match of YML.matchAll(/^\s{2}- from: (.+?)\s*$\n\s{4}to: (.+?)\s*$/gmu)) {
    entries.set(match[1].trim(), match[2].trim())
  }
  return entries
}

describe('角色头像素材进包', () => {
  it('electron-builder.yml 只把通用层头像目录拷进 extraResources，产品旧 assets 不再整目录拷贝', () => {
    const extra = extraResources()
    expect(extra.get(GENERIC_AVATARS), `extraResources 没有把 ${GENERIC_AVATARS} 打进包：装好后头像静默退回图形`)
      .toBe(GENERIC_AVATARS)
    expect(extra.get(PRODUCT_ASSETS), '产品 assets 已只剩页面 Vite 引用的 mi-*-analyst.jpg，不该再走 extraResources')
      .toBeUndefined()
  })

  it('代码引用的每个通用层头像文件都在磁盘上、且落点与运行时的相对路径一致', () => {
    const referenced = referencedGenericAvatars()
    expect(referenced.length, `在 ${SCAN_ROOTS.join('/')} 里没扫到通用头像引用，守卫空转了`).toBeGreaterThanOrEqual(12)

    const extra = extraResources()
    for (const relativePath of referenced) {
      const name = relativePath.replace(/^(@avatars|assets\/avatars)\//u, '')
      const to = extra.get(GENERIC_AVATARS)
      expect(to, `${GENERIC_AVATARS} 没有 extraResources 条目`).toBe(GENERIC_AVATARS)
      const packaged = slash(join(to ?? '<缺 to>', name))
      expect(packaged, `${name} 打包后落在 ${packaged}，而运行时读 ${GENERIC_AVATARS}/${name}`).toBe(`${GENERIC_AVATARS}/${name}`)

      const onDisk = join(REPO, GENERIC_AVATARS, name)
      expect(existsSync(onDisk), `代码引用了 ${relativePath}，磁盘上没有这个文件`).toBe(true)
      expect(statSync(onDisk).size, `${relativePath} 是空文件`).toBeGreaterThan(1024)
    }

    expect(referenced).toContain(`${GENERIC_AVATARS}/chief-avatar.jpg`)
    expect(referenced).toContain(`${GENERIC_AVATARS}/founder-avatar.jpg`)
    // 根 assets/avatars 的 12 张生肖徽记图仍随通用头像目录进包（渲染徽记经 @avatars 取用）。
    for (const zodiac of ZODIACS) {
      const rootZodiac = join(REPO, GENERIC_AVATARS, `zodiac-${zodiac}.jpg`)
      expect(existsSync(rootZodiac), `缺通用层生肖徽记图 ${GENERIC_AVATARS}/zodiac-${zodiac}.jpg`).toBe(true)
      expect(statSync(rootZodiac).size, `${GENERIC_AVATARS}/zodiac-${zodiac}.jpg 是空文件`).toBeGreaterThan(1024)
    }
  })

  it('十二生肖头像各自在有 ui/agentAvatar.ts 的能力包内，能力 ui 入口逐包导出且不再保留 assets/home', () => {
    const modules = capabilityAvatarModules()
    const wiring = readFileSync(join(REPO, PRODUCT_WIRING), 'utf8')
    expect(wiring, `${PRODUCT_WIRING} 应由根 assets/avatars 派生默认表`).toContain('assets/avatars')
    expect(wiring, `${PRODUCT_WIRING} 不应 import 能力包（平台不认识产品/能力实现）`).not.toContain('@capabilities/')
    expect(existsSync(join(REPO, LEGACY_PRODUCT_WIRING)), `${LEGACY_PRODUCT_WIRING} 已迁平台，不应回来`).toBe(false)
    const seen = new Set()
    for (const entry of modules) {
      expect(entry.asset, `${entry.modulePath} 没有静态 import ./assets/<file>`).toBeTruthy()
      expect(entry.zodiac, `${entry.modulePath} 没有声明 zodiac id`).toBeTruthy()
      expect(entry.asset, `${entry.modulePath} 的头像文件名应与 zodiac id 对应`).toBe(`${entry.zodiac}.png`)
      const onDisk = join(REPO, 'capabilities', entry.capability, 'ui', 'assets', entry.asset)
      expect(existsSync(onDisk), `${entry.modulePath} 引用的 ${onDisk} 不存在`).toBe(true)
      expect(statSync(onDisk).size, `${onDisk} 是空文件`).toBeGreaterThan(1024)
      const uiIndex = readFileSync(join(REPO, 'capabilities', entry.capability, 'ui', 'index.ts'), 'utf8')
      expect(uiIndex, `capabilities/${entry.capability}/ui/index.ts 没有导出 ./agentAvatar`).toContain("'./agentAvatar'")
      seen.add(entry.zodiac)
    }
    expect([...seen].sort()).toEqual([...ZODIACS].sort())
    expect(existsSync(join(REPO, PRODUCT_HOME)), `${PRODUCT_HOME} 应已删除（头像随能力包走）`).toBe(false)
  })
})

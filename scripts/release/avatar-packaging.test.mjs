import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 角色头像要**真的进包**：0.5.1 的安装包里没有 `Contents/Resources/assets/brand`，
 * 而头像读取按 `process.cwd()` 找 `assets/brand/<file>`——装好之后读不到，静默退回图形头像，
 * 界面上看不出来，日志里也没有一句。
 *
 * 现在头像分两处：
 *  - 通用层角色头像（小道童 / 祖师爷）：`assets/avatars/<file>`；
 *  - 产品角色包头像（十二生肖）：`products/market-intelligence/desktop/pages/intelligence/assets/<file>`，
 *    路径由产品角色表（`agentRoles.ts` 的 `avatarAsset`）声明，平台不手抄。
 *
 * 这条守卫钉住：运行时引用的相对路径、`electron-builder.yml` 的 `from` / `to`、磁盘文件
 * 三处指向同一个位置。任何一处被改到别处，装完就是「头像没了但不报错」。
 */

const REPO = process.cwd()
const GENERIC_AVATARS = 'assets/avatars'
const PRODUCT_AVATARS = 'products/market-intelligence/desktop/pages/intelligence/assets'
const YML = readFileSync(join(REPO, 'electron-builder.yml'), 'utf8')

/** 扫全仓（平台/产品/壳层）里出现的头像相对路径引用。 */
const SCAN_ROOTS = ['platform', 'apps', 'products']

function slash(path) {
  return path.split(sep).join('/')
}

function walk(dir, out) {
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

function referencedAvatarFiles() {
  const files = new Set()
  const patterns = [
    new RegExp(`${GENERIC_AVATARS}/([A-Za-z0-9._-]+\\.(?:jpe?g|png|webp))`, 'gu'),
    new RegExp(`${PRODUCT_AVATARS}/([A-Za-z0-9._-]+\\.(?:jpe?g|png|webp))`, 'gu')
  ]
  for (const root of SCAN_ROOTS) {
    if (!existsSync(join(REPO, root))) continue
    for (const file of walk(join(REPO, root), [])) {
      const source = readFileSync(file, 'utf8')
      for (const pattern of patterns) {
        for (const match of source.matchAll(pattern)) files.add(match[0])
      }
    }
  }
  return [...files].sort()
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
  it('electron-builder.yml 把两处头像目录拷到同一相对路径', () => {
    const extra = extraResources()
    expect(extra.get(GENERIC_AVATARS), `extraResources 没有把 ${GENERIC_AVATARS} 打进包：装好后头像静默退回图形`)
      .toBe(GENERIC_AVATARS)
    expect(extra.get(PRODUCT_AVATARS), `extraResources 没有把 ${PRODUCT_AVATARS} 打进包`).toBe(PRODUCT_AVATARS)
  })

  it('代码引用的每个头像文件都在磁盘上、且落点与运行时的相对路径一致', () => {
    const referenced = referencedAvatarFiles()
    // 空转防线：扫不到东西 ≠ 没问题（引用形状变了就要有人来改这条守卫）。
    expect(referenced.length, `在 ${SCAN_ROOTS.join('/')} 里没扫到头像引用，守卫空转了`).toBeGreaterThanOrEqual(14)

    const extra = extraResources()
    for (const relativePath of referenced) {
      const dir = relativePath.startsWith(`${GENERIC_AVATARS}/`) ? GENERIC_AVATARS : PRODUCT_AVATARS
      const name = relativePath.slice(dir.length + 1)
      const to = extra.get(dir)
      // 开发期：仓库根 + 相对路径；打包后：<resources> + yml 的 to + 文件名。
      // 两个基址不同，相对路径必须一模一样，否则打包后就是另一条路径。
      expect(to, `${dir} 没有 extraResources 条目`).toBe(dir)
      const packaged = slash(join(to ?? '<缺 to>', name))
      expect(packaged, `${name} 打包后落在 ${packaged}，而运行时读 ${relativePath}`).toBe(`${dir}/${name}`)

      const onDisk = join(REPO, dir, name)
      expect(existsSync(onDisk), `代码引用了 ${relativePath}，磁盘上没有这个文件`).toBe(true)
      expect(statSync(onDisk).size, `${relativePath} 是空文件`).toBeGreaterThan(1024)
    }
  })

  it('至少覆盖小道童、祖师爷与十二生肖（少一只就说明映射漏了）', () => {
    const referenced = referencedAvatarFiles()
    expect(referenced).toContain(`${GENERIC_AVATARS}/chief-avatar.jpg`)
    expect(referenced).toContain(`${GENERIC_AVATARS}/founder-avatar.jpg`)
    for (const zodiac of ['rat', 'ox', 'tiger', 'rabbit', 'dragon', 'snake', 'horse', 'goat', 'monkey', 'rooster', 'dog', 'pig']) {
      expect(referenced, `缺 ${zodiac} 的头像引用`).toContain(`${PRODUCT_AVATARS}/agent-${zodiac}.jpg`)
    }
  })
})

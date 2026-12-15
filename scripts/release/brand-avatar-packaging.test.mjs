import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 角色头像要**真的进包**：0.5.1 的安装包里没有 `Contents/Resources/assets/brand`，
 * 而头像读取按 `process.cwd()` 找 `assets/brand/<file>`——装好之后读不到，静默退回图形头像，
 * 界面上看不出来，日志里也没有一句。
 *
 * 这条守卫钉三处必须指向同一个相对路径：
 *   1. 运行时代码里写的那个相对路径（`assets/brand/<file>`，开发期基址=仓库根）；
 *   2. `electron-builder.yml` 的 `from` / `to`（打包后基址=`process.resourcesPath`）；
 *   3. 磁盘上真有这个文件。
 * 任何一处被改到别处，装完就是「头像没了但不报错」。
 */

const REPO = process.cwd()
const BRAND_DIR = 'assets/brand'
const YML = readFileSync(join(REPO, 'electron-builder.yml'), 'utf8')

/** 扫全仓（平台/产品/壳层）里出现的 `assets/brand/<file>` 引用。 */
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

function referencedBrandFiles() {
  const files = new Set()
  for (const root of SCAN_ROOTS) {
    if (!existsSync(join(REPO, root))) continue
    for (const file of walk(join(REPO, root), [])) {
      const source = readFileSync(file, 'utf8')
      for (const match of source.matchAll(/assets\/brand\/([A-Za-z0-9._-]+\.(?:jpe?g|png|webp))/gu)) {
        files.add(match[1])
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
  it('electron-builder.yml 把 assets/brand 拷到 <resources>/assets/brand', () => {
    const to = extraResources().get(BRAND_DIR)
    expect(to, `extraResources 没有把 ${BRAND_DIR} 打进包：装好后头像静默退回图形`).toBe(BRAND_DIR)
  })

  it('代码引用的每个头像文件都在磁盘上、且落点与运行时的相对路径一致', () => {
    const referenced = referencedBrandFiles()
    // 空转防线：扫不到东西 ≠ 没问题（引用形状变了就要有人来改这条守卫）。
    expect(referenced.length, `在 ${SCAN_ROOTS.join('/')} 里没扫到头像引用，守卫空转了`).toBeGreaterThanOrEqual(14)

    const to = extraResources().get(BRAND_DIR)
    for (const name of referenced) {
      const relativePath = `${BRAND_DIR}/${name}`
      // 开发期：仓库根 + 相对路径；打包后：<resources> + yml 的 to + 文件名。
      // 两个基址不同，相对路径必须一模一样，否则打包后就是另一条路径。
      expect(slash(join(BRAND_DIR, name)), name).toBe(relativePath)
      const packaged = slash(join(to ?? '<缺 to>', name))
      expect(packaged, `${name} 打包后落在 ${packaged}，而运行时读 ${relativePath}`).toBe(relativePath)

      const onDisk = join(REPO, BRAND_DIR, name)
      expect(existsSync(onDisk), `代码引用了 ${relativePath}，磁盘上没有这个文件`).toBe(true)
      expect(statSync(onDisk).size, `${relativePath} 是空文件`).toBeGreaterThan(1024)
    }
  })

  it('至少覆盖小道童、祖师爷与十二生肖（少一只就说明映射漏了）', () => {
    const referenced = referencedBrandFiles()
    expect(referenced).toContain('chief-avatar.jpg')
    expect(referenced).toContain('founder-avatar.jpg')
    for (const zodiac of ['rat', 'ox', 'tiger', 'rabbit', 'dragon', 'snake', 'horse', 'goat', 'monkey', 'rooster', 'dog', 'pig']) {
      expect(referenced, `缺 ${zodiac} 的头像引用`).toContain(`agent-${zodiac}.jpg`)
    }
  })
})

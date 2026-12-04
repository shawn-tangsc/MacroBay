import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

/**
 * 发版作业的「Electron 二进制必须先装」守卫。
 *
 * 由来（Electron 42 起）：`electron` 包不再在 postinstall 里下载二进制（RFC #22），改成首次运行按需下载。
 * 于是 `pnpm install` 之后 `node_modules/electron/dist` 是**空的**，`electron-builder` 就找不到
 * Electron.app。三个打包作业各自独立 install、各自打包，只要漏一处，那个平台就会在打包那一步挂——
 * 而这一步在本地开发时永远看不见（开发者机器上有旧 dist）。
 *
 * 判据是「位置」不是「出现过」：至少有一个 `install-electron` 步骤，**并且它在第一个 electron-builder
 * 步骤之前**。只断言出现过的话，把它挪到打包后面也照样绿。
 */

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const release = readFileSync(`${ROOT}.github/workflows/release.yml`, 'utf8')

/** 按 `jobs:` 下的两空格缩进切出每个作业的文本块；顶层键（`on:`/`env:`）是零缩进，不会进来。 */
function jobBlocks(source: string): Record<string, string[]> {
  const blocks: Record<string, string[]> = {}
  let current: string | null = null
  for (const line of source.split('\n')) {
    const job = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line)
    if (job) {
      current = job[1] as string
      blocks[current] = []
      continue
    }
    if (current !== null) (blocks[current] as string[]).push(line)
  }
  return blocks
}

const PACKAGING = /run:.*electron-builder/
const BINARY = /run:.*install-electron/

describe('发版作业：打包前必须显式下载 Electron 二进制', () => {
  const jobs = jobBlocks(release)
  const packagingJobs = Object.entries(jobs).filter(([, lines]) => lines.some((line) => PACKAGING.test(line)))

  it('至少存在一个真正打包的作业（否则这条守卫没有作用对象）', () => {
    expect(packagingJobs.length).toBeGreaterThan(0)
  })

  it.each(packagingJobs.map(([name]) => name))('%s：install-electron 在 electron-builder 之前', (name) => {
    const lines = jobs[name] as string[]
    const packaging = lines.findIndex((line) => PACKAGING.test(line))
    const binary = lines.findIndex((line) => BINARY.test(line))

    // 没装二进制时 electron-builder 找不到 dist/：报出来的是作业名，不是一句泛泛的期望失败。
    expect(binary, `${name} 缺少 \`pnpm exec install-electron\` 步骤`).toBeGreaterThanOrEqual(0)
    expect(binary, `${name} 的 install-electron 出现在打包之后，等于没装`).toBeLessThan(packaging)
  })
})

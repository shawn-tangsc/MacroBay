import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * `extraResources` 的每一条来源都必须真实存在（`build/` 下的生成物除外）。
 *
 * 2026-12-22 实测：`products/crypto/skills` 在 G20 清零后已被删掉，`electron-builder.yml` 却还留着
 * `from: products/crypto/skills → to: skills/product`。electron-builder 对不存在的来源只打一条
 * `file source doesn't exist` 警告然后跳过——打包照常绿，包里就是「以为有、其实没有」。
 * 这类条目必须由守卫直接红，而不是等装完发现少东西。
 *
 * `build/` 下的条目是打包前才生成的（`build/build-info.json`、`build/dsh` 的 stage 产物），
 * 各自有专属守卫（buildInfo / dsh-packaging / dsbot-extra-resources-guard），这里不重复判存在。
 */

const REPO = process.cwd()
const YML = readFileSync(join(REPO, 'electron-builder.yml'), 'utf8')
const GENERATED_PREFIX = 'build/'

/** `extraResources` 的 from → to 条目。 */
function extraResources(ymlText) {
  const entries = []
  for (const match of ymlText.matchAll(/^\s{2}- from: (.+?)\s*$\n\s{4}to: (.+?)\s*$/gmu)) {
    entries.push({ from: match[1].trim(), to: match[2].trim() })
  }
  return entries
}

describe('extraResources 来源与仓库实际目录一致', () => {
  it('没有指向不存在来源的条目', () => {
    const missing = extraResources(YML).filter(
      (entry) => !entry.from.startsWith(GENERATED_PREFIX) && !existsSync(join(REPO, entry.from))
    )
    expect(
      missing,
      `这些 extraResources 来源不存在（打包时只会警告并跳过）：\n${missing
        .map((entry) => `${entry.from} → ${entry.to}`)
        .join('\n')}`
    ).toEqual([])
  })

  it('不许用通配来源（多来源进同一目标会按拷贝顺序静默覆盖）', () => {
    const wildcards = extraResources(YML).filter((entry) => entry.from.includes('*'))
    expect(wildcards, `禁止通配的 extraResources 来源：${wildcards.map((entry) => entry.from).join(', ')}`).toEqual([])
  })

  it('解析不到任何条目时判红（守卫不许空转）', () => {
    expect(extraResources(YML).length).toBeGreaterThanOrEqual(10)
  })
})

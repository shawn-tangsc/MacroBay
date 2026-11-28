/**
 * 生成的导读常量必须与 `.md` 逐字一致，且每一份被路由表引用的 profile 都有正文。
 *
 * 两条判据各挡一类错：
 * 1. 改了 `.md` 没重新生成 → 常量还是旧的，产物里念的是上一版导读（这条红）。
 * 2. 路由表指向一个不存在的文件 → 运行时缺档（fail-closed 会把分析整条打死），这里先红。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { analysisProfileTexts } from './analysisProfileTexts'
import { analysisProfilesByCategory, analysisProfilesByModuleId } from './analysisProfiles'

const root = join(__dirname, '../../..')
const sourceDir = join(root, 'products/market-intelligence/agents/skills/market-analysis/profiles')

describe('generated analysis profile texts', () => {
  it('matches every profile markdown verbatim', () => {
    for (const [file, text] of Object.entries(analysisProfileTexts)) {
      const onDisk = readFileSync(join(sourceDir, file), 'utf8')
      expect(text, `${file} 与磁盘上的 markdown 不一致：改了 .md 要重新生成常量`).toBe(onDisk)
    }
  })

  it('covers every profile the routing tables point at', () => {
    const referenced = new Set<string>([
      ...Object.values(analysisProfilesByCategory).map(profile => profile.file),
      ...Object.values(analysisProfilesByModuleId).map(profile => profile.file)
    ])
    for (const file of referenced) {
      expect(analysisProfileTexts[file as keyof typeof analysisProfileTexts], `${file} 没有生成正文`).toBeTypeOf('string')
    }
    expect(referenced.size).toBe(Object.keys(analysisProfileTexts).length)
  })
})

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { positioningPolicy } from '../../../contracts/openInterestPositioning'

/**
 * 费率分档的**唯一来源**（2026-12-08 架构师定）：
 * - 中性区 = 拥挤档的一半，由常量派生，不写 0.015 字面量；
 * - 驾驶舱那份代码里不许出现 0.015 / 0.03 字面量——量程必须从 `positioningPolicy` 取。
 *
 * 反向验证：把派生改成字面量、或在 cockpit 目录里写一个 0.03，这条必须红。
 */
const cockpitDir = resolve(process.cwd(), 'products/market-intelligence/service/intelligence/cockpit')

function sourceFiles(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [full] : []
  })
}

describe('费率中性区必须由常量派生', () => {
  it('fundingNeutralBandPct === fundingCrowdedPct / 2', () => {
    expect(positioningPolicy.fundingNeutralBandPct).toBeCloseTo(positioningPolicy.fundingCrowdedPct / 2, 12)
  })

  it('驾驶舱目录不出现 0.015 / 0.03 字面量（量程与分档同源）', () => {
    const offenders = sourceFiles(cockpitDir).filter((file) => /\b0\.015\b|\b0\.03\b/.test(readFileSync(file, 'utf8')))
    expect(offenders, `这些文件写了费率字面量：${offenders.join(', ')}`).toEqual([])
  })
})

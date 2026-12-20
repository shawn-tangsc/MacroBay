import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { briefingCapabilityManifest } from './capability.manifest'
import { DAILY_BRIEFING_JOB } from './jobs/ids'

/**
 * briefing 的临时件到期清单棘轮（A9 收口）：
 * 1. 产品 `service/intelligence/daily-briefing/` 只剩测试，0 个实现/转发壳；
 * 2. 日报 IPC 旧转发壳已删（注册接线留产品并直引能力入口）；
 * 3. 日报 job id 只由本包 manifest 声明，产品旧 id 表只做兼容转出（到期 B4/A9 删）；
 * 4. 产品侧只留展示/挂载文件；README 登记剩余项与到期条件。
 */
const ROOT = join(import.meta.dirname, '../..')
const PRODUCT_DAILY = join(ROOT, 'products/market-intelligence/service/intelligence/daily-briefing')
const PRODUCT_IPC = join(ROOT, 'products/market-intelligence/service/intelligence/ipc')

describe('briefing 临时件与到期登记', () => {
  it('产品 daily-briefing/ 只剩测试：0 个非测试实现或转发壳', () => {
    const files = existsSync(PRODUCT_DAILY) ? readdirSync(PRODUCT_DAILY) : []
    expect(files.filter((name) => /\.(?:ts|tsx)$/u.test(name) && !/\.test\./u.test(name))).toEqual([])
  })

  it('产品旧 IPC 转发壳已删', () => {
    for (const file of ['registerDailyBriefingIpc.ts', 'registerDailyBriefingPeriodIpc.ts']) {
      expect(existsSync(join(PRODUCT_IPC, file)), file).toBe(false)
    }
  })

  it('日报 job id 只由本包 manifest 声明，产品只留兼容转发', () => {
    expect(briefingCapabilityManifest.jobs.map((job) => job.id)).toEqual([DAILY_BRIEFING_JOB])
    const compat = join(ROOT, 'products/market-intelligence/service/intelligence/jobs/intelligenceJobIds.ts')
    expect(existsSync(compat)).toBe(true)
    expect(readFileSync(compat, 'utf8')).toContain("from '@capabilities/briefing'")
  })

  it('产品侧只保留展示/挂载文件，README 登记了剩余项与到期条件', () => {
    for (const display of [
      'products/market-intelligence/desktop/pages/intelligence/hallBriefingRow.ts',
      'products/market-intelligence/desktop/pages/intelligence/hallBriefingMerge.ts',
      'products/market-intelligence/desktop/shared/ipc/marketAnalysisBriefingSanitizer.ts',
      'products/market-intelligence/desktop/pages/briefing-poster/index.tsx'
    ]) expect(existsSync(join(ROOT, display)), display).toBe(true)
    const readme = readFileSync(join(ROOT, 'capabilities/briefing/README.md'), 'utf8')
    for (const token of ['仍留产品侧与到期条件', 'intelligenceJobIds', 'hallBriefingRow', 'briefingUiText', 'expiryRegister.test.ts']) {
      expect(readme, `README 缺 ${token}`).toContain(token)
    }
  })
})

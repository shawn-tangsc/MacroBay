import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { briefingCapabilityManifest } from './capability.manifest'
import { BRIEFING_POSTER_WINDOW_ENTRY_ID } from './contracts/briefingIdentity'
import { DAILY_BRIEFING_JOB } from './jobs/ids'

/**
 * briefing 的临时件到期清单棘轮（A9 收口）：
 * 1. 产品 `service/intelligence/daily-briefing/` 只剩测试，0 个实现/转发壳；
 * 2. 日报 IPC 旧转发壳已删；`registerDailyBriefingIpc`/`PeriodIpc` 与 `contracts/briefingIpcMethods` 是统一路径的注册实现（configureBriefingRuntime 调用），产品侧不再有旧调用；
 * 3. 日报 job id 只由本包 manifest 声明；产品旧 id 表不再由本包断言、由殿开发删除；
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

  it('旧路径入口核对：IPC 注册归统一路径（configureBriefingRuntime），产品侧无 registerDailyBriefingIpc 旧调用', () => {
    const configure = readFileSync(join(ROOT, 'capabilities/briefing/entry/configureBriefingRuntime.ts'), 'utf8')
    expect(configure).toContain("import { registerDailyBriefingIpc } from '../ipc/registerDailyBriefingIpc'")
    expect(configure).toContain('ports.ipc.register')
    for (const file of [
      'products/market-intelligence/service/bootstrap.ts',
      'products/market-intelligence/service/intelligence/intelligenceModule.ts'
    ]) {
      const source = readFileSync(join(ROOT, file), 'utf8')
      expect(source, `${file} 仍有 registerDailyBriefingIpc 旧调用`).not.toContain('registerDailyBriefingIpc')
      expect(source, `${file} 仍有 registerDailyBriefingPeriodIpc 旧调用`).not.toContain('registerDailyBriefingPeriodIpc')
    }
    const readme = readFileSync(join(ROOT, 'capabilities/briefing/README.md'), 'utf8')
    expect(readme).toContain('installBriefMarketBackfill')
    expect(readme).toContain('dailyBriefingAiSettings')
  })

  it('日报 job id 只由本包 manifest 声明', () => {
    expect(briefingCapabilityManifest.jobs.map((job) => job.id)).toEqual([DAILY_BRIEFING_JOB])
  })

  it('产品侧只保留展示/挂载文件，README 登记了剩余项与到期条件', () => {
    for (const display of [
      'products/market-intelligence/desktop/shared/ipc/marketAnalysisBriefingSanitizer.ts'
    ]) expect(existsSync(join(ROOT, display)), display).toBe(true)
    expect(existsSync(join(ROOT, 'products/market-intelligence/desktop/pages/briefing-poster'))).toBe(false)
    const readme = readFileSync(join(ROOT, 'capabilities/briefing/README.md'), 'utf8')
    for (const token of ['仍留产品侧与到期条件', 'briefing.briefing-poster', 'windowEntries', 'briefingUiText', 'expiryRegister.test.ts']) {
      expect(readme, `README 缺 ${token}`).toContain(token)
    }
  })

  it('窗口入口由 manifest 声明，海报默认 entryId 走全局 id', () => {
    const entries = briefingCapabilityManifest.windowEntries
    expect(entries).toEqual([{
      id: 'briefing-poster',
      component: { module: './ui/page/BriefingPosterEntry.tsx', export: 'BriefingPosterEntry' }
    }])
    const entry = entries?.[0]
    expect(`${briefingCapabilityManifest.id}.${entry?.id}`).toBe('briefing.briefing-poster')
    expect(BRIEFING_POSTER_WINDOW_ENTRY_ID).toBe(`${briefingCapabilityManifest.id}.${entry?.id}`)
    const runtime = readFileSync(join(ROOT, 'capabilities/briefing/service/briefingPosterRuntime.ts'), 'utf8')
    expect(runtime).toContain('input.entryId ?? BRIEFING_POSTER_WINDOW_ENTRY_ID')
    expect(runtime).not.toContain("'briefing-poster'")
  })
})

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 临时件到期清单的**棘轮**（设计 §11.3.5）。
 *
 * 不写断言，六组搬完这些临时件就会变成第四套实现。这里登记每个临时件当前只许出现的文件：
 * - 到期把那笔做了 → 文件/符号被删 → 本用例红，要求同笔把清单改成「全仓 0 命中」；
 * - 新长出一个使用者 → 本用例红，要求走正式端口而不是继续扩散；
 * - event-watch 包自身对这些 data-sources 临时符号必须 **0 命中**。
 */
const ROOT = join(import.meta.dirname, '../../..')
const SCAN_ROOTS = ['capabilities', 'products', 'platform', 'apps', 'scripts'] as const

const TEMPORARIES: ReadonlyArray<{
  name: string
  /** 全仓只许出现在这些文件（到期删除后改成空数组）。 */
  allowed: readonly string[]
  needle: RegExp
}> = [
  {
    name: 'derivedReleaseCalendarPort → G11-3（parser 搬进 macro-research 后删）',
    allowed: [
      'capabilities/data-sources/adapters/metricParsers/derivedReleaseCalendarPort.ts',
      'capabilities/data-sources/adapters/metricParsers/blsEconomicSeriesParser.ts',
      'capabilities/data-sources/index.ts',
      'products/market-intelligence/service/intelligence/application/dataSourcePortBindings.ts'
    ],
    needle: /derivedReleaseCalendar/i
  },
  {
    name: 'symbolExposureMatcher 事件形状镜像 → G11-5（intelligence 收口后删）',
    allowed: [
      'capabilities/intelligence/index.ts'
    ],
    needle: /symbolExposureMatcher/
  },
  {
    name: 'data-sources 源项动作插槽（E5 后只留通用 extraAction 承载，无日历专用分支）',
    allowed: [
      'capabilities/data-sources/ui/SourcesSettingsPane.tsx',
      'capabilities/data-sources/ui/ProviderDetail.tsx',
      'capabilities/data-sources/ui/SourceConfigSurface.tsx',
      'capabilities/data-sources/contracts/sourcesUiPorts.ts',
      'products/market-intelligence/desktop/settings/intelligence-sources/sourcesUiRuntime.ts'
    ],
    needle: /sourceRowAction/
  }
]

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) { walk(full, out); continue }
    if (/\.(?:ts|tsx|mts)$/u.test(entry.name) && !/\.test\./u.test(entry.name)) out.push(full)
  }
  return out
}

function productionFiles(): string[] {
  return SCAN_ROOTS.flatMap((root) => walk(join(ROOT, root)))
    .map((full) => relative(ROOT, full).split(sep).join('/'))
}

describe('event-watch 临时件到期登记', () => {
  it('每个临时件的符号只许出现在登记文件里；到期删掉后请同步把 allowed 改空', () => {
    const files = productionFiles()
    for (const temp of TEMPORARIES) {
      const hits = files.filter((file) => temp.needle.test(readFileSync(join(ROOT, file), 'utf8')))
      expect(hits.sort(), `${temp.name}\n实际命中：${hits.join(', ')}`).toEqual([...temp.allowed].sort())
    }
  })

  it('event-watch 包自身对 data-sources 临时符号 0 命中', () => {
    const packageFiles = walk(join(ROOT, 'capabilities/event-watch'))
      .map((full) => relative(ROOT, full).split(sep).join('/'))
    for (const temp of TEMPORARIES) {
      const hits = packageFiles.filter((file) => temp.needle.test(readFileSync(join(ROOT, file), 'utf8')))
      expect(hits, `${temp.name} 泄进了 event-watch`).toEqual([])
    }
  })

  it('E3/E4 端口：永久端口未绑语义与 PolicyPathLinkPort 的必需端口语义由 calendarPorts.test.ts 钉住', () => {
    // 这里只防「清单被悄悄删掉」：读 README 的端口表，确认五个 E3 端口与两个 E4 端口都登记了到期。
    const readme = readFileSync(join(ROOT, 'capabilities/event-watch/README.md'), 'utf8')
    for (const port of [
      'CalendarNotifyPort', 'EventLandedPort', 'PolicyPathLinkPort', 'StreamLinePort',
      'createMarketCalendarDisplayNames', 'CalendarNotificationCopyPort', 'CalendarNotificationAuthorPort'
    ]) {
      expect(readme, `README 端口表缺 ${port}`).toContain(port)
    }
    expect(readme).toContain('永久')
    expect(readme).toContain('G11-3')
    expect(readme).toContain('G11-5')
    expect(readme).toContain('macro-research')
  })
})

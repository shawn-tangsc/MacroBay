/**
 * 通用层殿目录（`platform/agent-hall/**`）的边界守卫（架构师 2026-12-17 §11.1.1 ②③）。
 *
 * 通用层这一块只认「信封 + 存储 + 读口 + 名册/声明/详情三个端口」。它不认识任何具体能力：
 *   - 不许 import 产品的分析/市场状态/新闻/保留期模块，也不许 import `products/**`；
 *   - 源码里不许出现产品 id、生肖名、产品专属目录名。
 *
 * 允许一处历史遗留：表名常量 `mi_work_log`（现网表名）。批 2 重建表时改名，届时删掉这条豁免。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

import { describe, expect, it } from 'vitest'

const HALL_DIR = import.meta.dirname
const REPO_ROOT = join(HALL_DIR, '../..')

/**
 * 允许的历史遗留：只许出现在对应存储实现里，别的文件出现说明有人在读旧表/旧错误前缀。
 * - `store/workLogStore.ts`：旧表名 `mi_work_log`（迁移常量）。
 * - `store/hallIndex.ts`：旧表名 `mi_zodiac_hall_index` 与 `zodiac-hall:` 错误前缀（现网库表与调用方契约）；
 *   列名由表名派生，主代理人闭集由能力注册表名册驱动，没有写死角色名。
 * - `runtime/hallStreamLog.ts`：现网流水文件名 `zodiac-bus.log`（用户已确认的落盘路径，改名会丢 24h 流水）。
 */
const LEGACY_ALLOWED_BY_FILE: Readonly<Record<string, readonly string[]>> = {
  'store/workLogStore.ts': ['mi_work_log'],
  'store/hallIndex.ts': ['mi_zodiac_hall_index', 'zodiac-hall'],
  'runtime/hallStreamLog.ts': ['zodiac-bus.log']
}

/** 产品/能力内部模块：通用层一律不许直接引。 */
const FORBIDDEN_IMPORT_FRAGMENTS = [
  'products/',
  'frameworks/',
  '/analysis/',
  'market-state',
  '/news',
  'retention/analysis',
  'agentRoles'
]

const FORBIDDEN_WORDS = ['zodiac', '生肖', '小道童', '祖师爷', 'market-intelligence', 'crypto', 'intelligence/']

function isTestFile(name: string): boolean {
  return name.includes('.test.')
}

function sourceFiles(directory: string, out: string[] = []): string[] {
  for (const name of readdirSync(directory)) {
    const full = join(directory, name)
    if (statSync(full).isDirectory()) sourceFiles(full, out)
    else if ((name.endsWith('.ts') || name.endsWith('.tsx')) && !isTestFile(name)) out.push(full)
  }
  return out
}

const FILES = sourceFiles(HALL_DIR).map((full) => ({ full, text: readFileSync(full, 'utf8') }))
const rel = (full: string): string => relative(REPO_ROOT, full)

describe('agent-hall 通用层边界', () => {
  it('扫到了本目录的真实源码（空扫描集会让下面每条假绿）', () => {
    expect(FILES.length).toBeGreaterThan(0)
  })

  it('不 import 产品与能力内部模块（分析/市场状态/新闻/保留期/角色表）', () => {
    const offenders: string[] = []
    for (const file of FILES) {
      for (const match of file.text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/gu)) {
        const specifier = match[1] ?? ''
        for (const fragment of FORBIDDEN_IMPORT_FRAGMENTS) {
          if (specifier.includes(fragment)) offenders.push(`${rel(file.full)} → ${specifier}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('源码里没有产品词与生肖名（表名 `mi_work_log` 是唯一登记过的遗留）', () => {
    const offenders: string[] = []
    for (const file of FILES) {
      let text = file.text
      const allowed = Object.entries(LEGACY_ALLOWED_BY_FILE).find(([suffix]) => rel(file.full).endsWith(suffix))?.[1]
      for (const token of allowed ?? []) text = text.split(token).join('')
      for (const word of FORBIDDEN_WORDS) {
        if (text.includes(word)) offenders.push(`${rel(file.full)} :: ${word}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('产品里不再留「监看结果 → 写工作记录」的实现', () => {
    const productFiles = sourceFiles(join(REPO_ROOT, 'products'))
    const offenders: string[] = []
    for (const full of productFiles) {
      const text = readFileSync(full, 'utf8')
      if (full.endsWith('groupTaskMonitorWorkLogPorts.ts') || full.endsWith('wireGroupTaskMonitorJob.ts')) {
        offenders.push(`${rel(full)} :: implementation file`)
      }
      if (/(?:function|const)\s+(?:createGroupTaskMonitorWorkLogPorts|wireGroupTaskMonitorJob)\b/u.test(text)) {
        offenders.push(`${rel(full)} :: defines monitor work-log adaptation`)
      }
    }
    expect(offenders).toEqual([])
  })
})

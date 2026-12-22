import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * **结构棘轮：渲染专用读口只能住在 `rendering/`，只有 `ipc/` 与 `rendering/` 自身可以 import 它。**
 *
 * 契约 §10（架构师 2026-11-16）：判的是**位置与依赖方向**，不是命名。起因是简报线那条静态守卫
 * 认的是名字里有没有 `unmapped`——改一次名就瞎；而「简报不许 import `macro-calendar/` 目录族」
 * 也立不住（`dailyBriefingRenderLocalize.ts` 本来就引了那个目录里的东西）。
 *
 * **这条证明什么**：没有服务层文件从这个位置引用它（依赖方向单向）。
 * **这条不证明什么**：不证明「简报不会读未映射行」——那由简报线 `5391975` 的命名守卫 + 评审负责。
 * 两条分工不同，别把一条当成两条。
 */
// 收薄后服务层在能力包里：扫描 `capabilities/` 的生产文件；渲染层（`ui/`）和公开入口
// （`index.ts`/`browser.ts`）import/转出它是合法的，契约禁的是服务/应用/作业层反向 import 渲染专用读口。
const CAPABILITY_ROOT = resolve(process.cwd(), 'capabilities')
const READER = 'marketCalendarUnmappedMonthRead'

function allowedReaderImporter(path: string): boolean {
  return path.includes('/rendering/')
    || path.includes('/ipc/')
    || path.includes('/ui/')
    || /\/(?:index|browser)\.ts$/u.test(path)
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules') continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) { sourceFiles(full, out); continue }
    if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) out.push(full)
  }
  return out
}

describe('渲染专用读口的依赖方向', () => {
  it('**只有一份**：`rendering/` 之外不许再有同名文件（搬家用 `mv`，不是复制）', () => {
    // 2026-11-16 的事故：搬文件那笔只提交了「新建」，旧路径的删除留在索引里没进 HEAD，
    // 于是仓库里同时存在两份同名模块——而结构棘轮只查 import，查不出重复定义。
    const offenders = sourceFiles(CAPABILITY_ROOT)
      .map((file) => relative(CAPABILITY_ROOT, file))
      .filter((rel) => rel.endsWith(`${READER}.ts`) && !rel.includes('rendering/'))
    expect(offenders).toEqual([])
  })

  it('除 `ipc/` 与 `rendering/` 外，服务层没有任何文件 import 它', () => {
    const offenders: string[] = []
    for (const file of sourceFiles(CAPABILITY_ROOT)) {
      const rel = relative(CAPABILITY_ROOT, file)
      if (allowedReaderImporter(`/${rel}`)) continue
      const source = readFileSync(file, 'utf8')
      // 只看真正的 import/export 行：注释里提到它（比如「不许读」）不算引用。
      for (const line of source.split('\n')) {
        if (!/^\s*(import|export)\b.*\bfrom\b/.test(line) && !/^\s*import\s*\(/.test(line)) continue
        if (line.includes(READER)) { offenders.push(`${rel}: ${line.trim()}`); break }
      }
    }
    expect(offenders).toEqual([])
  })
})

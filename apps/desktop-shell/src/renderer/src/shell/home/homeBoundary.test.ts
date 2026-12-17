/**
 * 首页目录的边界守卫（用户 2026-12-15 / 架构师 2026-12-17 定）：
 * 壳层这一页**只做表现**——源码零产品词、零 `products/**` import、不读宿主能力。
 *
 * 为什么要机器守而不是靠记：这一页的内容（标题、角色名、身份词）本来是从产品页面搬过来的，
 * 复制粘贴一次就会把「十二生肖」「小道童」写进壳层，而平台红线（删掉 products/ 平台照样启动）
 * 从那一刻起就只靠人看。判据落在**使用处**：扫这个目录的每一条 import 与每一行字面量。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, relative } from 'node:path'

import { describe, expect, it } from 'vitest'

const HOME_DIR = join(import.meta.dirname)
const REPO_ROOT = join(HOME_DIR, '../../../../../..')

/** 产品/领域词：出现在壳层源码里就意味着身份没有走数据。 */
const FORBIDDEN_WORDS = [
  'market-intelligence',
  'zodiac',
  '十二生肖',
  '生肖',
  '小道童',
  '祖师爷',
  '观潮',
  'MacroBay',
  '子鼠',
  '丑牛'
]

/** 运行期能力：静态页不许发请求、读 IPC、碰存储。 */
const FORBIDDEN_RUNTIME = ['window.platform', 'ipcRenderer', 'fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage']

/**
 * 唯一允许读生成物的文件：内容容器与页头动作挂载点。它们的职责就是「把产品贡献取回来」，
 * 而读取通道只能是生成注册表（`@products/generated/*`）这一道接缝。
 */
const GENERATED_REGISTRY_IMPORTERS = new Set(['homeContentMount.tsx', 'HomeHeaderActionsMount.tsx'])

/** 这些文件是测试自己：断言里的词是「被判的东西」，不是用法点。 */
function isTestFile(name: string): boolean {
  return name.includes('.test.') || name.endsWith('.spec.ts') || name.endsWith('.spec.tsx')
}

function sourceFiles(directory: string, out: string[] = []): string[] {
  for (const name of readdirSync(directory)) {
    const full = join(directory, name)
    if (statSync(full).isDirectory()) {
      if (name === '__fixtures__') continue
      sourceFiles(full, out)
    } else if (name.endsWith('.ts') || name.endsWith('.tsx') || name.endsWith('.css')) {
      if (!isTestFile(name)) out.push(full)
    }
  }
  return out
}

const FILES = sourceFiles(HOME_DIR).map((full) => ({ full, text: readFileSync(full, 'utf8') }))

function rel(full: string): string {
  return relative(REPO_ROOT, full)
}

describe('首页壳层边界', () => {
  it('至少扫到了这一页的真实源码（空的扫描集会让下面每条都假绿）', () => {
    expect(FILES.length).toBeGreaterThanOrEqual(6)
  })

  it('只有内容容器能读生成物，其余文件零 products import', () => {
    const offenders: string[] = []
    const allowed: string[] = []
    for (const file of FILES) {
      for (const match of file.text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/gu)) {
        const specifier = match[1] ?? ''
        if (!specifier.includes('products/') && !specifier.startsWith('@products')) continue
        const entry = `${rel(file.full)} → ${specifier}`
        if (GENERATED_REGISTRY_IMPORTERS.has(basename(file.full)) && specifier === '@products/generated/shellRegistry') {
          allowed.push(entry)
          continue
        }
        offenders.push(entry)
      }
    }
    expect(offenders).toEqual([])
    // 允许的两处必须真的存在且恰是这两处：否则这条豁免会变成假绿或悄悄多一个读取点。
    expect(allowed.sort()).toEqual([...GENERATED_REGISTRY_IMPORTERS]
      .map((name) => `${rel(join(HOME_DIR, name))} → @products/generated/shellRegistry`)
      .sort())
  })

  it('头像不从 docs/ 取（不许运行期依赖文档目录）', () => {
    const offenders = FILES.filter((file) => file.text.includes('docs/assets')).map((file) => rel(file.full))
    expect(offenders).toEqual([])
  })

  it('源码里没有产品词：标题/角色名/身份词只能来自快照', () => {
    const offenders: string[] = []
    for (const file of FILES) {
      for (const word of FORBIDDEN_WORDS) {
        if (file.text.includes(word)) offenders.push(`${rel(file.full)} :: ${word}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('静态页不读宿主能力：没有 IPC、网络、本地存储', () => {
    const offenders: string[] = []
    for (const file of FILES) {
      for (const token of FORBIDDEN_RUNTIME) {
        if (file.text.includes(token)) offenders.push(`${rel(file.full)} :: ${token}`)
      }
    }
    expect(offenders).toEqual([])
  })
})

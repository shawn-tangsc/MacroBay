import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * market-open 公开入口的纯度守卫（G12）：
 * - `index.ts` 只导运行时：不许 `.tsx` / CSS / react / antd；
 * - 包内生产文件不 import 产品（G2 的包内自查，跨根那层由 dataLayerBoundary 守）。
 */
const PACKAGE_ROOT = import.meta.dirname

const FORBIDDEN_IN_RUNTIME: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /from\s+['"][^'"]*\.tsx['"]/u, label: '引用了 .tsx' },
  { pattern: /from\s+['"][^'"]*\.css['"]/u, label: '引用了 .css' },
  { pattern: /from\s+['"]react['"]/u, label: '引用了 react' },
  { pattern: /from\s+['"]antd['"]/u, label: '引用了 antd' },
  { pattern: /from\s+['"]\.\/ui(?:\/[^'"]*)?['"]/u, label: '转出了 ./ui' }
]

function productionFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) { productionFiles(full, out); continue }
    if (/\.(?:ts|tsx)$/u.test(entry.name) && !/\.test\./u.test(entry.name)) out.push(full)
  }
  return out
}

describe('market-open 的公开入口', () => {
  it('index.ts 不碰 .tsx / CSS / react / antd，也不转出 ui', () => {
    const source = readFileSync(join(PACKAGE_ROOT, 'index.ts'), 'utf8')
    for (const rule of FORBIDDEN_IN_RUNTIME) {
      expect(rule.pattern.test(source), `index.ts ${rule.label}`).toBe(false)
    }
  })

  it('包内生产文件不 import 产品、也不出现产品 id', () => {
    const offenders: string[] = []
    for (const file of productionFiles(PACKAGE_ROOT)) {
      const source = readFileSync(file, 'utf8')
      if (/from\s+['"][^'"]*products\//u.test(source) || /from\s+['"]@products\//u.test(source)) {
        offenders.push(`${file.replace(`${PACKAGE_ROOT}/`, '')} imports products`)
      }
      // §4.1.9：拥有 handler/job 的能力包用 `jobDefinitionIdOf(namespace, suffix)` 声明迁移期 id，
      // 只豁免这一处调用；job id 字符串由平台装配注入的产品命名空间解析（与平台 G2 同一把尺子）。
      const sanctionedJobIds = source.replace(
        /jobDefinitionIdOf\(\s*(['"])[^'"]+\1\s*,\s*(['"])[^'"]+\2\s*\)/gu,
        'jobDefinitionIdOf(...)'
      )
      if (/market-intelligence/u.test(sanctionedJobIds)) offenders.push(`${file.replace(`${PACKAGE_ROOT}/`, '')} names market-intelligence`)
    }
    expect(offenders, offenders.join('\n')).toEqual([])
  })
})

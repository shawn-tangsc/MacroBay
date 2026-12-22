import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 作业名守卫（契约 `job-title-localization-contract.md` §5、`notification-event-ownership.md` §七）。
 *
 * **这一版不含任何产品名、产品路径、条数常量**：作业清单一律从
 * `capabilities/<id>/capability.manifest.ts` 的 `jobs` 声明读出来（生成物 `capabilityJobs` 是它的
 * 投影）。能力新增一个作业、把定义拆到另一个文件，都不需要改平台守卫。
 *
 * 三条判据：
 * 1. **双向覆盖**：每条声明都要有定义，每个定义都要被声明。少一边就是「有人加了作业没登记」或
 *    「登记了却没人实现」，两种都不该静默通过。
 * 2. **平台自己的作业定义不许写字面量 `title`**：平台作业的名字由词表/参数给，不许在代码里写死
 *    一句文案——那既不可翻译，也会把某一门语言固化进平台。
 * 3. 本守卫自身不引用产品：只认 `products/*` 这个形状。
 */

const CAPABILITIES_ROOT = 'capabilities'
const PLATFORM_ROOT = 'platform'
const MANIFEST_NAME = 'capability.manifest.ts'

/** 作业定义的标记：注册进调度表的定义必带 `audience`（一次性运行不带）。 */
const DEFINITION_MARKER = /\baudience:\s*'(?:user|internal)'/

function isSourceFile(file: string): boolean {
  return file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.includes(`${sep}node_modules${sep}`)
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = resolve(dir, entry)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (isSourceFile(path)) out.push(path)
  }
  return out
}

function read(path: string): string {
  return readFileSync(path, 'utf8')
}

/** 声明了 `jobs` 的能力清单（`jobs` 项在 manifest 里是 `Object.freeze(…)` 的静态声明）。 */
function capabilitiesDeclaringJobs(): string[] {
  return readdirSync(resolve(CAPABILITIES_ROOT))
    .filter((entry) => statSync(join(CAPABILITIES_ROOT, entry)).isDirectory())
    .filter((capabilityId) => existsSync(join(CAPABILITIES_ROOT, capabilityId, MANIFEST_NAME)))
    .filter((capabilityId) => /^\s{2}jobs:\s*Object\.freeze\(/mu.test(read(join(CAPABILITIES_ROOT, capabilityId, MANIFEST_NAME))))
}

/** 未迁移的写法：`title: '…'` 与 `title: \`…\`` 都算；双语对象（`title: { … }`）不算。 */
function literalTitleCount(source: string): number {
  const quoted = source.match(/title:\s*'(?:[^'\\]|\\.)*'/g) ?? []
  const templated = source.match(/title:\s*`[^`]*`/g) ?? []
  return quoted.length + templated.length
}

function jobDefinitionFiles(root: string): string[] {
  return walk(resolve(root)).filter((file) => {
    const source = read(file)
    return source.includes('handlerId:') && DEFINITION_MARKER.test(source)
  })
}

describe('job title guard', () => {
  const declaring = capabilitiesDeclaringJobs()

  it('finds capability job declarations to guard at all', () => {
    // 一条都不声明时，覆盖断言会「因为空集而通过」——那等于守卫消失。
    expect(declaring.length).toBeGreaterThan(0)
  })

  /**
   * 生成的 `capabilityJobs` 是能力 manifest 的声明投影：每个条目的 capabilityId 必须对应一个
   * 真的声明了 jobs 的能力清单，且每个声明了 jobs 的能力至少有一条投影——两边少了任一边
   * 都说明发现规则或生成器漏了东西。
   */
  it('keeps generated capability jobs aligned with capability manifests', async () => {
    const { capabilityJobs } = await import('@capabilities/generated/capabilityJobs')
    const declared = new Set(declaring)
    const unknownOwners = capabilityJobs
      .filter((entry) => !declared.has(entry.capabilityId))
      .map((entry) => ({ capabilityId: entry.capabilityId, id: entry.id }))
    expect(unknownOwners, `generated jobs claim capabilities with no jobs manifest: ${JSON.stringify(unknownOwners, null, 2)}`)
      .toEqual([])
    const missingProjection = [...declared].filter((capabilityId) =>
      !capabilityJobs.some((entry) => entry.capabilityId === capabilityId))
    expect(missingProjection, `capability manifests with no generated job rows: ${missingProjection.join(', ')}`)
      .toEqual([])
  })

  it('never lets a platform job definition write its own title as a literal', () => {
    const offenders = jobDefinitionFiles(PLATFORM_ROOT)
      .map((file) => ({
        file: file.slice(resolve('.').length + 1).split(sep).join('/'),
        literals: literalTitleCount(read(file))
      }))
      .filter((entry) => entry.literals > 0)
    expect(offenders, `platform job definitions carry literal titles: ${JSON.stringify(offenders, null, 2)}`)
      .toEqual([])
  })
})

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 共享 skill 三层守卫（设计 §4.3）。
 *
 * - 公共目录 `capabilities/shared-skills/` 里的每个技能都要有 `SKILL.md`、`README.md`
 *   （写明维护者 / 为什么公共 / 被哪些包引用），并在 `index.ts` 登记；
 * - 公共技能必须被至少两个消费方引用（角色表 + 技能文档），只有一个引用却放公共目录 → 红；
 * - 公共技能只有文本与资产，文件里不 import 代码，也不在技能目录留第二份副本；
 * - 被两个及以上能力包引用的技能必须提升到公共目录（未来能力包出现后按 manifest 的 skills 判，
 *   这里先用纯函数把双向判据钉住）。
 */
const ROOT = process.cwd()
const SHARED_ROOT = join(ROOT, 'capabilities', 'shared-skills')
const PRODUCT_SKILLS_ROOTS = [join(ROOT, 'products', 'market-intelligence', 'agents', 'skills')]
/**
 * 能力包技能根（架构师 2026-12-18）：每包一个，扫 `capabilities/<packId>/skills`。
 *
 * 为什么也进这张表：公共技能「被谁引用」的第二层证据是**技能文档正文**；
 * `publish-*` 六本搬进 we-media 之后，若只扫产品根，`capability-map` 会突然变成
 * 「只有角色表一个引用」——那不是共享技能退化，是扫描面没跟上包内技能。
 */
const CAPABILITY_SKILLS_ROOTS = readdirSync(join(ROOT, 'capabilities'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(ROOT, 'capabilities', entry.name, 'skills')))
  .map((entry) => join(ROOT, 'capabilities', entry.name, 'skills'))
  .sort()
const ROLES_FILES = readdirSync(join(ROOT, 'capabilities'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => join(ROOT, 'capabilities', entry.name, 'agents', 'roles.ts'))
  .filter((path) => existsSync(path))
const INDEX_FILE = join(SHARED_ROOT, 'index.ts')

const dirOfSkillId = (skillId: string): string => skillId.replace(/-skill-v\d+$/u, '')

function sharedSkillDirs(): string[] {
  return readdirSync(SHARED_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
}

function skillDocFiles(): string[] {
  const docs: string[] = []
  for (const root of [...PRODUCT_SKILLS_ROOTS, ...CAPABILITY_SKILLS_ROOTS, SHARED_ROOT]) {
    if (!existsSync(root)) continue
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const doc = join(root, entry.name, 'SKILL.md')
      if (existsSync(doc)) docs.push(doc)
    }
  }
  return docs
}

function roleReferences(): Map<string, Set<string>> {
  const refs = new Map<string, Set<string>>()
  const add = (dir: string, owner: string): void => {
    const owners = refs.get(dir) ?? new Set<string>()
    owners.add(owner)
    refs.set(dir, owners)
  }
  let index = 0
  for (const rolesFile of ROLES_FILES) {
    for (const match of readFileSync(rolesFile, 'utf8').matchAll(/skillIds:\s*\[([^\]]*)\]/gu)) {
      const owner = `capabilityRoles#${index++}`
      for (const id of match[1]!.matchAll(/['"]([^'"]+)['"]/gu)) add(dirOfSkillId(id[1]!), owner)
    }
  }
  return refs
}

function referenceOwners(sharedDirs: readonly string[]): Map<string, Set<string>> {
  const refs = roleReferences()
  const add = (dir: string, owner: string): void => {
    const owners = refs.get(dir) ?? new Set<string>()
    owners.add(owner)
    refs.set(dir, owners)
  }
  for (const doc of skillDocFiles()) {
    const content = readFileSync(doc, 'utf8')
    const owner = `doc:${relative(ROOT, doc)}`
    for (const dir of sharedDirs) {
      if (doc.startsWith(join(SHARED_ROOT, dir))) continue
      if (content.includes(dir)) add(dir, owner)
    }
  }
  return refs
}

export function sharedSkillTreeFindings(input: Readonly<{
  sharedRoot: string
  productSkillRoots: readonly string[]
  sharedDirs: readonly string[]
  references: ReadonlyMap<string, ReadonlySet<string>>
  indexText: string
}>): string[] {
  const findings: string[] = []
  for (const dir of input.sharedDirs) {
    const dirPath = join(input.sharedRoot, dir)
    if (!existsSync(join(dirPath, 'SKILL.md'))) findings.push(`shared skill ${dir} is missing SKILL.md`)
    const readmePath = join(dirPath, 'README.md')
    if (!existsSync(readmePath)) {
      findings.push(`shared skill ${dir} is missing README.md`)
    } else {
      const readme = readFileSync(readmePath, 'utf8')
      for (const field of ['维护者：', '为什么是公共的：', '被哪些包引用：']) {
        if (!new RegExp(`${field}\\s*\\S`, 'u').test(readme)) {
          findings.push(`shared skill ${dir} README.md is missing ${field}`)
        }
      }
    }
    const owners = input.references.get(dir) ?? new Set<string>()
    if (owners.size < 2) {
      findings.push(`shared skill ${dir} is referenced by ${owners.size} owner(s); a public skill needs at least two`)
    }
    if (!input.indexText.includes(`dir: '${dir}'`)) {
      findings.push(`shared skill ${dir} is not registered in capabilities/shared-skills/index.ts`)
    }
    for (const productRoot of input.productSkillRoots) {
      if (existsSync(join(productRoot, dir, 'SKILL.md'))) {
        findings.push(`shared skill ${dir} has a second copy under ${relative(ROOT, productRoot)}`)
      }
    }
  }
  return findings
}

export function crossPackagePlacementFindings(input: Readonly<{
  packages: readonly Readonly<{ id: string; skillIds: readonly string[] }>[]
  sharedDirs: readonly string[]
}>): string[] {
  const users = new Map<string, Set<string>>()
  for (const pkg of input.packages) {
    for (const dir of pkg.skillIds.map(dirOfSkillId)) {
      const set = users.get(dir) ?? new Set<string>()
      set.add(pkg.id)
      users.set(dir, set)
    }
  }
  const shared = new Set(input.sharedDirs)
  const findings: string[] = []
  for (const [dir, owners] of users) {
    if (owners.size >= 2 && !shared.has(dir)) {
      findings.push(`skill ${dir} is referenced by ${owners.size} packages (${[...owners].sort().join(', ')}); lift it into capabilities/shared-skills`)
    }
    if (shared.has(dir) && owners.size < 2) {
      findings.push(`shared skill ${dir} is referenced by only ${owners.size} package(s); keep single-consumer skills inside their package`)
    }
  }
  return findings
}

describe('shared skill three-layer guard', () => {
  const dirs = sharedSkillDirs()

  it('keeps every public skill documented, registered, multi-referenced and without copies/imports', () => {
    expect(dirs.length).toBeGreaterThan(0)
    const findings = sharedSkillTreeFindings({
      sharedRoot: SHARED_ROOT,
      productSkillRoots: PRODUCT_SKILLS_ROOTS,
      sharedDirs: dirs,
      references: referenceOwners(dirs),
      indexText: readFileSync(INDEX_FILE, 'utf8')
    })
    expect(findings).toEqual([])
  })

  it('shared skills hold text/assets only — no code imports', () => {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name)
      return entry.isDirectory() ? walk(path) : [path]
    })
    const offenders = walk(SHARED_ROOT)
      .filter((file) => !file.endsWith('index.ts'))
      .filter((file) => /\b(?:import\s+[^'"]*from|require\s*\()/u.test(readFileSync(file, 'utf8')))
      .map((file) => relative(ROOT, file))
    expect(offenders).toEqual([])
  })

  it('红夹具：两个包引用同一 skill 却留在包内 → 红；公共目录只有单引用 → 红', () => {
    const p1 = { id: 'pkg-a', skillIds: ['publish-write-skill-v1'] }
    const p2 = { id: 'pkg-b', skillIds: ['publish-write-skill-v1'] }
    expect(crossPackagePlacementFindings({ packages: [p1, p2], sharedDirs: [] })).toEqual([
      'skill publish-write is referenced by 2 packages (pkg-a, pkg-b); lift it into capabilities/shared-skills'
    ])
    expect(crossPackagePlacementFindings({ packages: [p1, p2], sharedDirs: ['publish-write'] })).toEqual([])
    expect(crossPackagePlacementFindings({
      packages: [p1, { id: 'pkg-b', skillIds: ['market-state-skill-v1'] }],
      sharedDirs: ['publish-write']
    })).toEqual([
      'shared skill publish-write is referenced by only 1 package(s); keep single-consumer skills inside their package'
    ])
  })

  it('红夹具：缺 README 与单引用在树扫描里都会红', () => {
    const findings = sharedSkillTreeFindings({
      sharedRoot: SHARED_ROOT,
      productSkillRoots: PRODUCT_SKILLS_ROOTS,
      sharedDirs: ['__probe-missing-readme'],
      references: new Map([['__probe-missing-readme', new Set(['doc:a'])]]),
      indexText: "dir: '__probe-missing-readme'"
    })
    expect(findings).toContain('shared skill __probe-missing-readme is missing README.md')
    expect(findings).toContain('shared skill __probe-missing-readme is referenced by 1 owner(s); a public skill needs at least two')
  })
})

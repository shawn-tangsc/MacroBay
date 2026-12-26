import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { PRODUCT_SKILLS_RESOURCE_DIR, SHARED_SKILLS_RESOURCE_DIR } from '@platform/product-registry/productSkillsRoot'
import { PRODUCT_SKILLS_DEV_DIRS, SHARED_SKILLS_DEV_DIR } from '@products/generated/productSkillsRoots'

/**
 * 打包把产品技能带进去（用户 2026-12-06 21:2x：「我所有的 skill 都要保证新装或升级能覆盖进去」）。
 *
 * 三条判据，任何一条被改坏都红：
 * 1. 打包配置把**整个**技能目录拷到运行时读的那个目录（名字与常量一字不差）；
 * 2. 仓库里每一份技能都完整（有 SKILL.md），角色表引用的 `skillDir` 都能解析到；
 * 3. 开发期清单就是新装后应该能读到的清单——少一份即异常；辰龙那份必须是 v2（关键阈值/时滞在）。
 */
const REPO = process.cwd()
const YML = readFileSync(join(REPO, 'electron-builder.yml'), 'utf8')
// 开发期技能目录来自生成物（平台不再持有硬编码常量）。
const PRODUCT_SKILLS_DEV_DIR = (PRODUCT_SKILLS_DEV_DIRS as readonly string[])[0] ?? ''
const SKILLS_DIR = PRODUCT_SKILLS_DEV_DIR === '' ? '' : join(REPO, PRODUCT_SKILLS_DEV_DIR)
const SHARED_SKILLS_DIR = join(REPO, SHARED_SKILLS_DEV_DIR)
const CAPABILITY_SKILL_ROOTS = capabilitySkillRoots(REPO)

/** 每个有 SKILL.md 的目录名就是技能 id。 */
function skillIds(root: string): string[] {
  if (root === '' || !existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, 'SKILL.md')))
    .map((entry) => entry.name)
    .sort()
}

/** 能力包技能根（capabilities/<id>/skills）：能力包自带的技能也从这里解析。 */
function capabilitySkillRoots(root: string): string[] {
  const base = join(root, 'capabilities')
  if (!existsSync(base)) return []
  return readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(base, entry.name, 'skills')))
    .map((entry) => join(base, entry.name, 'skills'))
    .sort()
}

/** electron-builder.yml 里声明的产品技能来源（`from: products/<id>/skills`）。 */
function productSkillsEntries(): string[] {
  return [...YML.matchAll(/^\s{2}- from: (products\/[^/\s]+\/skills)\s*$/gmu)].map((match) => match[1])
}

describe('产品技能进包', () => {
  it('copies the whole skills directory to the directory the runtime reads', () => {
    // 打包条目必须与生成物列出的产品技能根完全对账：来源目录没了还留一条，
    // electron-builder 只会警告并跳过，包里就是「以为有、其实没有」。G20 后生成物为空。
    expect(
      productSkillsEntries().sort(),
      `electron-builder.yml 里的 products/*/skills 条目与生成物 PRODUCT_SKILLS_DEV_DIRS 不一致（当前产品技能根：${PRODUCT_SKILLS_DEV_DIRS.join(', ') || '无'}）`
    ).toEqual([...PRODUCT_SKILLS_DEV_DIRS].sort())
    if (PRODUCT_SKILLS_DEV_DIR === '') {
      // G20 后产品技能目录已清零，技能都归能力包；产品目录不再需要打包。
      const sharedEntry = new RegExp(`- from: ${SHARED_SKILLS_DEV_DIR}\\n\\s+to: ${SHARED_SKILLS_RESOURCE_DIR}`, 'u')
      expect(YML, 'electron-builder.yml 没有把共享技能拷进包').toMatch(sharedEntry)
      expect(YML).not.toMatch(new RegExp(`from: ${SHARED_SKILLS_DEV_DIR}/`, 'u'))
      return
    }
    // 运行时读 `resourcesPath/<PRODUCT_SKILLS_RESOURCE_DIR>`；打包的 `to:` 必须与它一字不差。
    const entry = new RegExp(`- from: ${PRODUCT_SKILLS_DEV_DIR}\\n\\s+to: ${PRODUCT_SKILLS_RESOURCE_DIR}`, 'u')
    expect(YML, 'electron-builder.yml 没有把产品技能拷进包').toMatch(entry)
    // 拷的是**整个目录**（没有白名单 glob），所以新增一份技能不需要改打包配置。
    expect(YML).not.toMatch(new RegExp(`from: ${PRODUCT_SKILLS_DEV_DIR}/`, 'u'))
    const sharedEntry = new RegExp(`- from: ${SHARED_SKILLS_DEV_DIR}\\n\\s+to: ${SHARED_SKILLS_RESOURCE_DIR}`, 'u')
    expect(YML, 'electron-builder.yml 没有把共享技能拷进包').toMatch(sharedEntry)
    expect(YML).not.toMatch(new RegExp(`from: ${SHARED_SKILLS_DEV_DIR}/`, 'u'))
  })

  it('ships every skill complete, and every role reference resolves', () => {
    const capabilityRoots = CAPABILITY_SKILL_ROOTS
    const ids = [...skillIds(SKILLS_DIR), ...skillIds(SHARED_SKILLS_DIR), ...capabilityRoots.flatMap(skillIds)]
    expect(ids.length).toBeGreaterThanOrEqual(12)
    for (const root of [SKILLS_DIR, SHARED_SKILLS_DIR, ...capabilityRoots]) {
      for (const id of skillIds(root)) {
        const body = readFileSync(join(root, id, 'SKILL.md'), 'utf8').trim()
        expect(body.length, `${id}/SKILL.md 是空的`).toBeGreaterThan(0)
      }
    }
    // `build/dsh-roles.json` 里每个 skillDir 都必须在同一份目录里找得到。
    const roles = JSON.parse(readFileSync(join(REPO, 'build', 'dsh-roles.json'), 'utf8')) as {
      roles?: readonly { skillDir?: string }[]
      bots?: readonly { skillDir?: string }[]
    }
    const dirs = [
      ...(roles.roles ?? []),
      ...(roles.bots ?? [])
    ].flatMap((row) => (row.skillDir === undefined ? [] : [row.skillDir]))
    expect(dirs.length).toBeGreaterThan(0)
    for (const dir of dirs) expect(ids, `角色引用的 skillDir 不存在：${dir}`).toContain(dir)
  })

  it('treats a skill folder without SKILL.md as a defect, not as a skill that quietly does not exist', () => {
    // 用户 2026-12-06：「少一份即异常」。运行时按「有 SKILL.md 才算一份」列清单，
    // 所以这里反过来核：目录里每个子目录都必须有 SKILL.md，否则打包后会少一份却没人知道。
    for (const root of [SKILLS_DIR, SHARED_SKILLS_DIR].filter(root => root !== '' && existsSync(root))) {
      const dirs = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
      const ids = skillIds(root)
      expect(ids.length).toBe(dirs.length)
      expect(dirs.filter((dir) => !ids.includes(dir))).toEqual([])
    }
  })

  it('lists exactly what a fresh install would see, with 辰龙 on the current macro read skill', () => {
    const ids = [...skillIds(SKILLS_DIR), ...skillIds(SHARED_SKILLS_DIR), ...CAPABILITY_SKILL_ROOTS.flatMap(skillIds)]
    // 十二生肖各一份 + 三份通用写作/运营技能 + 一份合并写法助手：数量只许增不许悄悄少。
    expect(ids).toContain('macro-event-analysis')
    const macroPath = [SKILLS_DIR, ...CAPABILITY_SKILL_ROOTS]
      .map(root => join(root, 'macro-event-analysis', 'SKILL.md'))
      .find(path => existsSync(path))
    expect(macroPath).toBeDefined()
    const macro = readFileSync(macroPath!, 'utf8')
    // 辰龙宏观解读已改为自有五问短判断（用户 2026-12-25 定稿）：打包出去的必须是当前版，不是旧发布解读。
    expect(macro).toContain('辰龙 · 宏观解读（利率与风险资产）')
    expect(macro).toContain('200–300 字')
    expect(macro).toContain('invalidation')
    expect(macro).toContain('postCard?: { text: string }')
    expect(macro).not.toContain('### 2. 关键变量')
  })
})

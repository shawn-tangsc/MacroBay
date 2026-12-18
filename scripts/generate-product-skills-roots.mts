/**
 * 生成 `products/generated/productSkillsRoots.ts`：产品技能在**开发期仓库内**的相对目录清单。
 *
 * 为什么要有它（架构师 2026-12-08 裁定）：平台代码里不许出现产品 id，也不许写死
 * `<产品>/agents/skills` 这种路径；「每个产品的技能在哪」是产品侧约定，由生成器持有，
 * `scripts/` 不在 productBoundary 守卫的扫描范围内，产物放在 `@products/generated/` 下
 * ——那是平台唯一被允许 import 的产品侧目录。
 *
 * 用法：`node --experimental-strip-types scripts/generate-product-skills-roots.mts`
 * 产物进仓，并有「重新生成与树上逐字相同」的守卫（见 productSkillsRoots.generated.test.ts）。
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()
const OUTPUT = join(ROOT, 'products', 'generated', 'productSkillsRoots.ts')

const productsDir = join(ROOT, 'products')
const dirs: string[] = []
for (const entry of readdirSync(productsDir, { withFileTypes: true })) {
  if (!entry.isDirectory() || entry.name === 'generated') continue
  const skills = join(productsDir, entry.name, 'agents', 'skills')
  if (!existsSync(skills)) continue
  dirs.push(`products/${entry.name}/agents/skills`)
}
dirs.sort()

const sharedSkillsDir = 'capabilities/shared-skills'
if (!existsSync(join(ROOT, sharedSkillsDir))) {
  console.error(`generate-product-skills-roots: 缺少共享技能目录 ${sharedSkillsDir}`)
  process.exit(1)
}

const rendered = `/**
 * 生成物，请勿手改（scripts/generate-product-skills-roots.mts）。
 *
 * 产品技能与跨能力共享技能在开发期仓库内的相对目录。平台只 import 这份生成物，
 * 不写死任何产品路径、能力层路径与 id。
 */
export const PRODUCT_SKILLS_DEV_DIRS = [
${dirs.map((dir) => `  '${dir}'`).join(',\n')}
] as const

export const SHARED_SKILLS_DEV_DIR = '${sharedSkillsDir}'
`

// 逐字节比较：内容没变就一个字节都不写——否则 verify 的 postflight 会把「跑一次生成器」
// 判成「有人在验证期间改了树」（countTouchedSince 看 mtime），整轮结论作废。
if (existsSync(OUTPUT) && readFileSync(OUTPUT, 'utf8') === rendered) {
  console.log(`productSkillsRoots unchanged (${dirs.length} 个产品技能目录)`)
} else {
  writeFileSync(OUTPUT, rendered, 'utf8')
  console.log(`productSkillsRoots: ${dirs.length} 个产品技能目录`)
}

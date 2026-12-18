/**
 * 生成物，请勿手改（scripts/generate-product-skills-roots.mts）。
 *
 * 产品技能与跨能力共享技能在开发期仓库内的相对目录。平台只 import 这份生成物，
 * 不写死任何产品路径、能力层路径与 id。
 */
export const PRODUCT_SKILLS_DEV_DIRS = [
  'products/market-intelligence/agents/skills'
] as const

export const SHARED_SKILLS_DEV_DIR = 'capabilities/shared-skills'

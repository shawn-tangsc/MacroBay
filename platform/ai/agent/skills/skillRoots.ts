import { join } from 'node:path'

/**
 * 内置技能的扫描根（用户 2026-12-16 把 `resources/skills` 下那两本与祖师爷的两本起卦技能
 * 一起搬进平台技能根 `platform/ai/agent/skills`，打包后落在 `<resources>/skills/platform`，
 * 与产品根 `skills/product` 并列、互不嵌套）。
 *
 * 两处各说自己的位置：开发期基址是仓库根（`app.getAppPath()`），打包后基址是
 * `process.resourcesPath`。相对路径必须与 `electron-builder.yml` 的 `to:` 一字不差，
 * `scripts/release/platform-skills-packaging.test.mjs` 钉住这条对应关系。
 *
 * 单独成文件的原因：`platform/desktop/main/app.ts` 贴着体积门禁（基线 1243 行），
 * 这段只是路径决策，与引导顺序无关，放在技能能力自己名下更合适。
 */
export const PLATFORM_SKILLS_DEV_DIR = ['platform', 'ai', 'agent', 'skills'] as const
export const PLATFORM_SKILLS_RESOURCE_DIR = ['skills', 'platform'] as const

export function builtinSkillResourceRoots(input: Readonly<{
  /** 开发期 = 仓库根；打包后 = 应用包根。 */
  appPath: string
  /** 打包后 = `process.resourcesPath`。 */
  resourcesPath: string
}>): string[] {
  return [
    join(input.appPath, ...PLATFORM_SKILLS_DEV_DIR),
    join(input.resourcesPath, ...PLATFORM_SKILLS_RESOURCE_DIR)
  ]
}

/**
 * 运行时当前实际存在的平台技能根：开发期取仓库路径，打包后取 `resourcesPath` 那一条。
 * 两条都不存在时返回 undefined，由调用方决定怎么记，不在这里造一个不存在的路径。
 */
export function existingPlatformSkillsRoot(input: Readonly<{
  appPath: string
  resourcesPath?: string
  exists: (path: string) => boolean
}>): string | undefined {
  const roots = [
    join(input.appPath, ...PLATFORM_SKILLS_DEV_DIR),
    ...(input.resourcesPath === undefined ? [] : [join(input.resourcesPath, ...PLATFORM_SKILLS_RESOURCE_DIR)])
  ]
  return roots.find(input.exists)
}

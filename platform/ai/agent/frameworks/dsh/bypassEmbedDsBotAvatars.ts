/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 图片头像：哪些角色有素材、怎么读、以及「这个 bot 的头像要不要我们写」的**唯一判断点**。
 *
 * 从 `bypassEmbedDsBotRoster` 拆出来（那个文件到 500 行上限），行为一个字不变。
 * 单独成文件还有一个好处：两条返回路径共用的那份判断可以直接被用例断言三种结果，
 * 不必绕经整个 roster。
 */

import { existsSync, readFileSync } from 'node:fs'

import { PLATFORM_ROLE_AVATAR_ASSETS, resolveAssetPath } from '@platform/ai/agent/roles/roleAssets.ts'

/** 头像 data URL 上限（ds-bot 的 avatar.image 上限）。 */
export const AVATAR_DATA_URL_LIMIT = 160_000

/**
 * 有图片头像的生肖（其余仍是图形头像）。**运行期读文件转 data URL**，不构建期烘：
 * 构建期烘要在生成器里再写一份路径表（那是另一条线的文件），而这里读一次文件很便宜；
 * 读不到就退回图形头像，不阻塞建角色。
 *
 * 素材统一为 512×512 JPEG（约 45–50 KB，base64 后仍远低于 160 000 上限），
 * 由用户提供的原图居中裁方生成——竖版原图不裁会把人脸压扁。
 */
export const ZODIAC_AVATAR_ASSETS: Readonly<Record<string, string>> = Object.freeze({
  'zodiac-rat': 'assets/brand/agent-rat.jpg',
  'zodiac-ox': 'assets/brand/agent-ox.jpg',
  'zodiac-tiger': 'assets/brand/agent-tiger.jpg',
  'zodiac-rabbit': 'assets/brand/agent-rabbit.jpg',
  'zodiac-dragon': 'assets/brand/agent-dragon.jpg',
  'zodiac-snake': 'assets/brand/agent-snake.jpg',
  'zodiac-horse': 'assets/brand/agent-horse.jpg',
  'zodiac-goat': 'assets/brand/agent-goat.jpg',
  'zodiac-monkey': 'assets/brand/agent-monkey.jpg',
  'zodiac-rooster': 'assets/brand/agent-rooster.jpg',
  'zodiac-dog': 'assets/brand/agent-dog.jpg',
  'zodiac-pig': 'assets/brand/agent-pig.jpg'
})

/**
 * 全部角色的头像素材：十二生肖来自产品角色表（id 由产品角色表派生），
 * 小道童与祖师爷来自平台角色定义（`PLATFORM_ROLE_AVATAR_ASSETS`）。
 * 两者同一形状，统一走一个解析器，不为平台角色另开特例。
 */
export const ROLE_AVATAR_ASSETS: Readonly<Record<string, string>> = Object.freeze({
  ...ZODIAC_AVATAR_ASSETS,
  ...PLATFORM_ROLE_AVATAR_ASSETS
})

export type AvatarReadInput = Readonly<{
  readFile?: (path: string) => Buffer | string
  exists?: (path: string) => boolean
  /** `app.isPackaged`；缺省看 `process.resourcesPath`（打包后才有）。 */
  packaged?: boolean
  cwd?: string
  resourcesPath?: string | undefined
}>

/** 读一个角色的图片头像；读不到返回 undefined（退回图形）。 */
export function readRosterAvatarImage(
  id: string,
  input: AvatarReadInput = {}
): string | undefined {
  const asset = ROLE_AVATAR_ASSETS[id]
  if (asset === undefined) return undefined
  const resourcesPath = 'resourcesPath' in input ? input.resourcesPath : process.resourcesPath
  const resolved = resolveAssetPath({
    asset,
    packaged: input.packaged ?? resourcesPath !== undefined,
    cwd: input.cwd ?? process.cwd(),
    ...(resourcesPath === undefined ? {} : { resourcesPath }),
    exists: input.exists ?? ((path) => existsSync(path))
  })
  if (!resolved.ok) return undefined
  try {
    const readFile = input.readFile ?? ((path: string) => readFileSync(path))
    const bytes = readFile(resolved.path)
    const dataUrl = `data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}`
    return dataUrl.length > AVATAR_DATA_URL_LIMIT ? undefined : dataUrl
  } catch {
    return undefined
  }
}

/**
 * 「这个 bot 的头像要不要我们写」——**唯一判断点**，两条返回路径都调它。
 *
 * 规则（用户 2026-12-05）：只在我们创建、且当前头像仍是我们写过的那个值时才替换；
 * 用户挑过形状 / 换过图 → 一律不动，并说清为什么跳过（日志里要能看出是人改过，不是漏了）。
 */
export type AvatarUpgradeDecision =
  | { action: 'update'; botId: string }
  | { action: 'skip'; reason: 'avatar-present' | 'avatar-shape-user' }
  | { action: 'none' }

export function decideAvatarUpgrade(input: {
  plan: { id: string; name: string; shape: string; avatarImage?: string }
  bots: readonly { id: string; name: string; avatarImage?: string; avatarShape?: string }[]
  rosterMap: Readonly<Record<string, string>>
}): AvatarUpgradeDecision {
  if (input.plan.avatarImage === undefined) return { action: 'none' }
  const knownId = input.rosterMap[input.plan.id]
  const bot = input.bots.find((candidate) => candidate.id === knownId || candidate.name === input.plan.name)
  if (bot === undefined) return { action: 'none' }
  if (bot.avatarImage !== undefined && bot.avatarImage !== '') return { action: 'skip', reason: 'avatar-present' }
  if (bot.avatarShape !== undefined && bot.avatarShape !== input.plan.shape) {
    return { action: 'skip', reason: 'avatar-shape-user' }
  }
  return { action: 'update', botId: bot.id }
}

/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 旁路侧的十二生肖角色**不在平台里手写第二份**：构建期脚本
 * `scripts/generate-bypass-embed-roles.mts` 从产品的 `contracts/agentRoles.ts`（唯一真源）
 * 渲染出 `build/bypass-embed-roles.json`，这里只读文件。
 *
 * 理由与共用写法那条完全相同：平台不许 import 产品代码（分层规矩），而这份数据必须与产品
 * 那张表逐字一致——两份手抄的名单迟早会漂，且不会有任何用例报错。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export type GeneratedBypassRole = Readonly<{
  id: string
  name: string
  description: string
  order: number
  /** 主技能目录（旧字段，旁路按它认「审稿发帖」那一只）。 */
  skillDir: string
  /** 这个角色要挂的全部技能目录，按角色表里的顺序；缺省时等价于 [skillDir]。 */
  skillDirs: readonly string[]
  persona: string
  /**
   * 侧栏分组名：写手/小弟带**主人**的模块名，普通角色就是自己的 name。
   * 生成脚本一处派生；平台不按名字猜。
   */
  sectionName?: string
  /** 小弟分类（固定枚举）；普通角色没有。 */
  category?: 'evidence' | 'verify' | 'fetch' | 'digest'
  /** false = 不建常驻 bot，派单时按 id 现建现用（小弟）。 */
  seedOnStartup?: boolean
  /** owner | deputy：小弟自成一组。 */
  groupKind?: 'owner' | 'deputy'
  /** DSH 内置出网工具（裸名，不是 mcp__macrobay__）。 */
  builtinTools?: readonly ('web_fetch' | 'web_search')[]
  /** 改名前的旧显示名（认领迁移用）。 */
  previousNames?: readonly string[]
  /** 这一档允许用的只读工具（产品能力目录里的 id；MCP 那一侧只映射只读，写工具根本不会出现）。 */
  tools: readonly string[]
  /** 角色头像素材（产品角色包提供的相对路径）；没有图片头像的角色缺省。 */
  avatarAsset?: string
  /** 侧栏颜色（平台调色板里的名字）；缺省由建 bot 那侧回落 `violet`。 */
  color?: string
}>

const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0

/** 读构建期渲染的那份角色表；读不到或不合法就返回空（调用方据此只留手写的那几条）。 */
export function readGeneratedBypassRoles(): readonly GeneratedBypassRole[] {
  const fromEnv = globalThis.process.env.MACROBAY_BYPASS_EMBED_ROLES
  const raw = fromEnv !== undefined && fromEnv.trim().length > 0
    ? fromEnv
    : readFileOrUndefined(join(globalThis.process.cwd(), 'build', 'bypass-embed-roles.json'))
  if (raw === undefined) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  const list = (parsed as { roles?: unknown }).roles
  if (!Array.isArray(list)) return []
  const out: GeneratedBypassRole[] = []
  const seen = new Set<string>()
  for (const item of list) {
    const role = item as Partial<Record<keyof GeneratedBypassRole, unknown>>
    if (!text(role.id) || !text(role.name) || !text(role.description) || !text(role.skillDir) || !text(role.persona)) return []
    if (typeof role.order !== 'number' || !Number.isSafeInteger(role.order)) return []
    const dirs = (role as { skillDirs?: unknown }).skillDirs
    if (dirs !== undefined && (!Array.isArray(dirs) || dirs.length === 0 || !dirs.every(text))) return []
    if (seen.has(role.id)) return []
    const tools = (role as { tools?: unknown }).tools
    if (!Array.isArray(tools) || !tools.every(text)) return []
    const avatarAsset = (role as { avatarAsset?: unknown }).avatarAsset
    if (avatarAsset !== undefined && !text(avatarAsset)) return []
    seen.add(role.id)
    out.push(Object.freeze({
      id: role.id, name: role.name, description: role.description,
      order: role.order, skillDir: role.skillDir,
      skillDirs: Object.freeze(Array.isArray(dirs) && dirs.length > 0 ? [...dirs as string[]] : [role.skillDir]),
      persona: role.persona,
      ...(avatarAsset === undefined ? {} : { avatarAsset }),
      ...(typeof (role as { sectionName?: unknown }).sectionName === 'string'
        ? { sectionName: (role as { sectionName: string }).sectionName }
        : {}),
      ...((role as { category?: unknown }).category === 'evidence' || (role as { category?: unknown }).category === 'verify'
        || (role as { category?: unknown }).category === 'fetch' || (role as { category?: unknown }).category === 'digest'
        ? { category: (role as { category: 'evidence' | 'verify' | 'fetch' | 'digest' }).category }
        : {}),
      ...(typeof (role as { seedOnStartup?: unknown }).seedOnStartup === 'boolean'
        ? { seedOnStartup: (role as { seedOnStartup: boolean }).seedOnStartup }
        : {}),
      ...((role as { groupKind?: unknown }).groupKind === 'owner' || (role as { groupKind?: unknown }).groupKind === 'deputy'
        ? { groupKind: (role as { groupKind: 'owner' | 'deputy' }).groupKind }
        : {}),
      ...(Array.isArray((role as { previousNames?: unknown }).previousNames)
        ? { previousNames: Object.freeze([...((role as { previousNames: string[] }).previousNames)]) }
        : {}),
      ...(Array.isArray((role as { builtinTools?: unknown }).builtinTools)
        ? { builtinTools: Object.freeze([...((role as { builtinTools: ('web_fetch' | 'web_search')[] }).builtinTools)]) }
        : {}),
      ...(typeof (role as { color?: unknown }).color === 'string' && ((role as { color: string }).color).trim() !== ''
        ? { color: (role as { color: string }).color.trim() }
        : {}),
      tools: Object.freeze([...tools])
    }))
  }
  return Object.freeze(out)
}

/**
 * 只读能力的事实副本（「数据常识」用，2026-12-11）：id / 双语标题 / 必填参数 / 顶层返回字段。
 *
 * 只搬事实、不搬归属：谁最清楚由运行时按角色表 `tools` 反查，平台不手抄第二份名单。
 * 读不到就返回空数组——调用方据此**不注入**那段常识（宁可没有，也不写半份清单）。
 */
export type GeneratedReadCapability = Readonly<{
  id: string
  title: Readonly<{ 'zh-CN': string; 'en-US': string }>
  required: readonly string[]
  outputs: readonly string[]
}>

export function readGeneratedReadCapabilities(): readonly GeneratedReadCapability[] {
  const fromEnv = globalThis.process.env.MACROBAY_BYPASS_EMBED_ROLES
  const raw = fromEnv !== undefined && fromEnv.trim().length > 0
    ? fromEnv
    : readFileOrUndefined(join(globalThis.process.cwd(), 'build', 'bypass-embed-roles.json'))
  if (raw === undefined) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  const list = (parsed as { capabilities?: unknown }).capabilities
  if (!Array.isArray(list)) return []
  const out: GeneratedReadCapability[] = []
  for (const item of list) {
    const capability = item as { id?: unknown; title?: Record<string, unknown>; required?: unknown; outputs?: unknown }
    if (!text(capability.id)) return []
    const zh = capability.title?.['zh-CN']
    const en = capability.title?.['en-US']
    if (!text(zh) || !text(en)) return []
    if (!Array.isArray(capability.required) || !capability.required.every(text)) return []
    if (!Array.isArray(capability.outputs) || !capability.outputs.every(text)) return []
    out.push(Object.freeze({
      id: capability.id,
      title: Object.freeze({ 'zh-CN': zh, 'en-US': en }),
      required: Object.freeze([...capability.required]),
      outputs: Object.freeze([...capability.outputs])
    }))
  }
  return Object.freeze(out)
}

function readFileOrUndefined(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

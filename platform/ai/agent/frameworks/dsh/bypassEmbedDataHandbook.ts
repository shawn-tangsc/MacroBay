/**
 * 「数据常识」：每个 bot 的 instructions 里注入的那一段（2026-12-11 用户要求）——
 * 这台应用里有什么数据、每一块谁最清楚、怎么取、取不到怎么说。
 *
 * 三条不许破的口径：
 * 1. **不手抄清单**：数据块与工具名从能力目录的生成物（`build/bypass-embed-roles.json`）来，
 *    归属按角色表 `tools` 反查——某个能力出现在谁的工具清单里，那一块就归谁。
 * 2. **不编**：生成物读不到就不注入那段（宁可没有，也不写半份清单）。
 * 3. **不越界**：每只的「你这块怎么读」只列它自己 `tools` 里的能力；写了取不到的工具，
 *    比不写更糟（守卫在 `bypassEmbedDataHandbook.test.ts`）。
 */
import { readGeneratedBypassRoles, readGeneratedReadCapabilities } from './bypassEmbedGeneratedRoles.ts'
import { BYPASS_MCP_SERVER_NAME } from './bypassEmbedMcp.ts'

/** 这段话里固定出现的锚句：守卫据此断言「每只 bot 的 instructions 里都有这段」。 */
export const DATA_HANDBOOK_MARKER = '数据常识（这台应用里有什么数据、谁最清楚、怎么取）'

const qualified = (tool: string): string => `mcp__${BYPASS_MCP_SERVER_NAME}__${tool}`

/**
 * 通用段：数据块按「谁最清楚」分组 + 三条怎么取 / 取不到怎么说。
 * 数据块标题用能力目录的中文标题（读者与模型都读得懂），工具名用它真正能点到的全名。
 */
export function buildDataHandbook(input?: {
  /**
   * 派活口径写不写工具名：
   * - 'named'（祖师爷、小道童）：写 `delegate_work` 与 `mcp__macrobay__ask_bot` + workflow；
   * - 'generic'（十二生肖/写手/小弟）：**不写派活工具名**——用户 2026-12-10 定「那 11 只人设里
   *   不加派活用法，等真要用时那只再写」，写了就撞 `bypassEmbedDsBotRoster.test` 的守卫。
   */
  delegation?: 'named' | 'generic'
}): string {
  const capabilities = readGeneratedReadCapabilities()
  const roles = readGeneratedBypassRoles()
  if (capabilities.length === 0 || roles.length === 0) return ''
  const byId = new Map(capabilities.map((capability) => [capability.id, capability]))
  // 归属：按角色表顺序第一个带着这把工具的角色。同一条数据被几只共用时，列第一个主人的名字即可
  // （读者问「谁最清楚」要的是一个名字，不是一张表）。
  const owned = new Map<string, string[]>()
  for (const role of [...roles].sort((a, b) => a.order - b.order)) {
    for (const tool of role.tools) {
      const capability = byId.get(tool)
      if (capability === undefined) continue
      const list = owned.get(role.name) ?? []
      if (!list.includes(capability.title['zh-CN'])) list.push(capability.title['zh-CN'])
      owned.set(role.name, list)
    }
  }
  const blocks = [...owned.entries()]
    .filter(([, titles]) => titles.length > 0)
    .map(([name, titles]) => `${name}：${titles.join('、')}`)
  return [
    DATA_HANDBOOK_MARKER,
    `这台应用的关键数据块，按「谁最清楚」分组（${blocks.join('；')}）。`,
    // 两条**现场核对过**的数据状态（Chief 2026-12-11 要求写进常识，免得模型拿代理当真指数、
    // 或反过来把有数据的说成空的）：这是事实陈述，不是规则；数据状态变了要连同这句一起更新。
    '已知数据状态（2026-12-11 现场核对）：跨资产 BTC/ETH 5 分钟 K 线在库且是分钟级新；'
      + '纳指真腿 USTEC 停在 11-13，现在那条腿走 QQQUSDT 代理——引用时要标「代理」，不许当真指数。',
    '怎么取：① 你自己手上有的工具（见下面「你这块怎么读」）直接调，别绕；',
    input?.delegation === 'generic'
      // 2026-12-12 用户定调：干完的人自己推动下一环。用法必须写进常识，否则工具在手也不会用。
      ? '② 你自己没有的，交给那一块最清楚的角色：**要叫同群的另一个 bot 干活，用 `delegate_work`，填对方的完整名**'
        + '（群里 @ 只是给人看的，叫不醒人）；派出去的结果回到你这里，不许自己编一个数顶上。'
      : '② 你自己没有的，交给那一块的主人（怎么派按上面的分流，不在这里重复）；不许自己编一个数顶上。',
    '③ 取不到就说清哪一块取不到、原因是什么（源没采 / 读口坏 / 不归我），不许沉默，也不许拿近似值顶。',
    // 2026-12-13 真机：`ask_bot` 没在这个会话的工具表里（unknown tool），模型就悄悄改用 delegate_work 顶替，
    // 读者那头看到的是「没建群」。工具不在表里我们改不了，但「别拿别的工具冒充」可以写进常识。
    '④ **工具不在你的表里时，不许换一把工具顶替它**（例如 `ask_bot` 用不了就改用 `delegate_work` 去办同一件事），'
      + '要先把「这次没做成、为什么（哪个工具不可用）」原样告诉读者，再问要不要换个办法。',
    // 2026-12-13 Chief 拍：单号是「这一次请求」的键，不是「同素材」的键。重试沿用同号（幂等还在），
    // 读者要重发同一素材才换号；平台不自动派生——自动加后缀会把真重试也变成新单。
    ...(input?.delegation === 'named'
      ? ['⑤ 发帖单号：**单号＝这一次请求**——重试沿用同一个号；读者要重发同一素材时换号'
        + '（`post-<英文短名>-<YYYYMMDD>-r2`，再重发 `-r3`），平台不自动派生；复用旧号会被当成重放。']
      : [])
  ].join('\n')
}

/**
 * 每只自己那一段：工具名 + 必填参数 + 顶层返回字段。只列它 `tools` 里的能力。
 * 一个工具都没有（或生成物读不到）就返回空串：不注入空壳段落。
 */
export function buildRoleReadingLines(tools: readonly string[]): string {
  const capabilities = readGeneratedReadCapabilities()
  if (capabilities.length === 0) return ''
  const byId = new Map(capabilities.map((capability) => [capability.id, capability]))
  const lines = tools.flatMap((tool) => {
    const capability = byId.get(tool)
    // 目录里没有的（或写工具）不出现：会话里点不到的工具，写了等于骗自己。
    if (capability === undefined) return []
    const params = capability.required.length === 0 ? '无必填参数' : `必填参数 ${capability.required.join('、')}`
    const outputs = capability.outputs.length === 0 ? '返回见工具说明' : `返回 ${capability.outputs.slice(0, 6).join('、')}`
    return [`· \`${qualified(tool)}\`（${capability.title['zh-CN']}）：${params}；${outputs}`]
  })
  if (lines.length === 0) return ''
  return ['你这块怎么读（工具名 + 参数 → 返回什么）：', ...lines].join('\n')
}

/** 一只 bot 的整段（通用段 + 自己那段）；两段都空就返回空串。 */
export function buildDataCommonSense(
  tools: readonly string[],
  input?: { delegation?: 'named' | 'generic' }
): string {
  return [buildDataHandbook(input), buildRoleReadingLines(tools)]
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join('\n\n')
}

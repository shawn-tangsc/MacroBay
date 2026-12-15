/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 「角色配置读不出来」的唯一出路（用户 2026-12-11）：**从代码里的花名册清单重建 dsbot-roster.json**。
 *
 * ## 为什么需要它
 *
 * 我们写这份文件的方式是「读最新 → 合并 → 写」。文件一旦坏了，读失败就不写——
 * 于是它**永远不会自愈**，而「应用」在那种状态下本来就不许点。读者没有任何出路。
 *
 * ## 只做一件事
 *
 * ```
 * 读       代码里的清单（plans）+ 当前现有 bot（按名字认），**不读那份坏文件当依据**
 * 写       同一个原子写函数（临时文件 + rename，失败不留半截）
 * 不做     不删 bot、不删会话、不改人设、不发任何 HTTP（零 delete 请求是用例盯着的）
 * ```
 *
 * ## 幂等
 *
 * 同一份输入调两次，输出**逐字节相同**：键排序、固定缩进、不写时间戳。
 *
 * ## 拿不到 id 的角色
 *
 * 映射里该角色就没有条目——下次启动按「缺就补」去建，而不是在这里猜一个 id。
 * 这一点会在结果的 `unknownRoles` 里列出来，让调用方如实告诉读者「有几只还没对上」。
 */

import { renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { readRosterFile, rosterMapPath, type RosterFile, type RosterMap } from './bypassEmbedDsBotState.ts'

export type RebuildRosterConfigInput = {
  root: string
  /** 代码里的花名册清单（角色 id + 当前显示名）。 */
  plans: readonly { id: string; name: string }[]
  /** 当前已知的 bot（按名字认）；拿不到就传空数组。 */
  bots?: readonly { id: string; name: string }[]
  log?: (event: string, fields?: Record<string, unknown>) => void
}

export type RebuildRosterConfigResult =
  | { ok: true; roleCount: number; unknownRoles: string[] }
  | { ok: false; failure: { kind: 'unwritable' | 'io-error'; detail: string } }

/** 稳定序列化：键排序、两空格缩进，保证同一份输入两次写出逐字节相同。 */
export function serializeRosterFile(file: RosterFile): string {
  const sortedBots: RosterMap = {}
  for (const key of Object.keys(file.bots).sort()) sortedBots[key] = file.bots[key]!
  const ordered: Record<string, unknown> = {}
  for (const key of Object.keys(file).sort()) {
    ordered[key] = key === 'bots' ? sortedBots : file[key]
  }
  return `${JSON.stringify({ ...ordered, version: 1 }, null, 2)}\n`
}

function classify(error: unknown): 'unwritable' | 'io-error' {
  const code = (error as { code?: unknown } | null)?.code
  return code === 'EACCES' || code === 'EPERM' || code === 'EROFS' ? 'unwritable' : 'io-error'
}

export async function rebuildRosterConfig(input: RebuildRosterConfigInput): Promise<RebuildRosterConfigResult> {
  const existing = readRosterFile(input.root)
  const known = new Set((input.bots ?? []).map((bot) => bot.id))
  const byName = new Map((input.bots ?? []).map((bot) => [bot.name, bot.id]))

  const bots: RosterMap = {}
  const unknownRoles: string[] = []
  for (const plan of input.plans) {
    const fromFile = existing?.bots?.[plan.id]
    // 文件里那个 id 还活着就用它；否则按名字找当前 bot；都没有就不写这条（下次按「缺就补」建）。
    const resolved = fromFile !== undefined && known.has(fromFile)
      ? fromFile
      : byName.get(plan.name)
    if (resolved === undefined) {
      unknownRoles.push(plan.id)
      continue
    }
    bots[plan.id] = resolved
  }

  // 只保留我们认识的键（快照等原样留着；坏文件读不出来时 existing 为 null，写出来就是干净的一份）。
  const next: RosterFile = {
    ...(existing ?? {}),
    version: 1,
    bots
  }

  const target = rosterMapPath(input.root)
  const temp = join(input.root, `.dsbot-roster.${globalThis.process.pid}.tmp`)
  try {
    writeFileSync(temp, serializeRosterFile(next), 'utf8')
    renameSync(temp, target)
  } catch (error) {
    try {
      rmSync(temp, { force: true })
    } catch {
      // 清理失败不掩盖真正的错因。
    }
    const detail = error instanceof Error ? error.message : String(error)
    input.log?.('roster.rebuild-config-failed', { kind: classify(error), detail })
    return { ok: false, failure: { kind: classify(error), detail } }
  }

  input.log?.('roster.rebuild-config', { roleCount: Object.keys(bots).length, unknown: unknownRoles.length })
  return { ok: true, roleCount: Object.keys(bots).length, unknownRoles }
}

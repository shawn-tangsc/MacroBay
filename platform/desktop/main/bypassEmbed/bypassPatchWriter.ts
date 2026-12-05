/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * profile 覆盖层（`<DSH_HOME>/profiles/web/cordis.patch.yml`）的**唯一写者**。
 *
 * ## 为什么要有这一个文件
 *
 * 2026-12-05 真机事故：`welcomeNoticeVersion` 那一段在某次重写后整个消失（预览版说明又弹了），
 * 而同一份文件里 `workspace-controller` 出现了**两行**——这说明某个写者的「已经写过了」判断
 * 落空、文件被重写过一次。四个写者（工作区目录 / 预置智能体 / 首启说明 / MCP 端点，外加 ds-bot）
 * 各自 `readFileSync` 再 `writeFileSync`，谁也不知道别人刚写了什么；一次判断失误就是永久丢段，
 * 而且**没有任何东西会报错**。
 *
 * 现在所有段落都由这里拼装：
 *  - 只有我们的**标记段**会被替换（每段自带起止标记），标记以外的内容（用户手写的、别处的覆盖行）逐字保留；
 *  - 写盘是原子的（临时文件 + rename），不会留下半截文件；
 *  - 写完**读回校验**：请求写的每一段都必须真的在文件里，缺一段就返回具名失败（不许假装成功）。
 *
 * 覆盖它的界面/配置的地方照规矩写清：这是往它的覆盖层里插行；它升级后若改了 patch 语法，
 * 失效表现是「观潮的预置没生效」，而每次启动的 `bypass-embed.patch` 日志会指出缺的是哪一段。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** 每个标记段的起止；`key` 同时用作日志里的段名。 */
export const PATCH_SECTIONS = {
  presets: ['# ── 观潮内置智能体（由观潮写入；改产品里的角色定义，不要手改这一段）──', '# ── 观潮内置智能体结束 ──'],
  notice: ['# ── 观潮首启说明（由观潮写入：旁路默认不显示它的产品说明）──', '# ── 观潮首启说明结束 ──'],
  dsbot: ['# ── 观潮出厂策略（ds-bot：关自升级、关遥测、关代码模式；由观潮写入）──', '# ── 观潮出厂策略结束 ──'],
  mcp: ['# ── 观潮平台能力（MCP；由观潮写入，每次启动更新端口与令牌）──', '# ── 观潮平台能力结束 ──']
} as const

export type PatchSectionKey = keyof typeof PATCH_SECTIONS

export type PatchWriteResult =
  | { status: 'written' | 'unchanged'; present: PatchSectionKey[] }
  | { status: `failed: ${string}`; present: PatchSectionKey[] }

/** 文件里现在有哪些段（诊断用；也是「本该有哪几段」的判据）。 */
export function presentSections(text: string): PatchSectionKey[] {
  return (Object.keys(PATCH_SECTIONS) as PatchSectionKey[]).filter((key) => {
    const [begin, end] = PATCH_SECTIONS[key]
    return text.includes(begin) && text.includes(end)
  })
}

/** 把一段标记段从文本里摘掉（连同标记）；不完整的标记（只有头没有尾）也一并清掉。 */
function stripSection(text: string, begin: string, end: string): string {
  const start = text.indexOf(begin)
  if (start < 0) return text
  const endAt = text.indexOf(end, start)
  const stop = endAt < 0 ? text.length : endAt + end.length
  return `${text.slice(0, start)}${text.slice(stop)}`
}

const WORKSPACE_ROW = '- id: workspace-controller'

/** 摘掉我们那一行工作区覆盖（可能有重复行；这正是 2026-12-05 见到的形状）。 */
function stripWorkspaceRows(text: string): string {
  const lines = text.split('\n')
  const kept: string[] = []
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index]?.trim() === WORKSPACE_ROW) {
      // 这一行的块：`- id:` 行 + 其后以缩进/空行延续的内容。
      index += 1
      while (index < lines.length && (lines[index]!.startsWith('  ') || lines[index]!.trim() === '')) {
        if (lines[index]!.trim() === '') break
        index += 1
      }
      index -= 1
      continue
    }
    kept.push(lines[index]!)
  }
  return kept.join('\n')
}

export type BypassPatchSections = {
  /** 要写的工作区目录段（`workspace-controller.documentsDirectory`）；不传就保留原样。 */
  workspaceDirectory?: string
  /** 各标记段的完整文本（含标记）；不传就保留原样。 */
  presets?: string
  notice?: string
  dsbot?: string
  mcp?: string
  /** 要摘掉的段（例如开关关着时的 ds-bot 策略块）。 */
  remove?: readonly PatchSectionKey[]
}

/** 纯函数：给定现有文本与要写的段，算出下一份文本。便于用例覆盖各种顺序。 */
export function assemblePatch(existing: string, sections: BypassPatchSections): string {
  let text = existing
  // 先摘掉要重写的标记段；没要求重写的段原样不动（别人的、用户手写的内容也就不会被碰）。
  const order: Array<[PatchSectionKey, string | undefined]> = [
    ['presets', sections.presets],
    ['notice', sections.notice],
    ['dsbot', sections.dsbot],
    ['mcp', sections.mcp]
  ]
  for (const [key, body] of order) {
    if (body === undefined) continue
    const [begin, end] = PATCH_SECTIONS[key]
    text = stripSection(text, begin, end)
  }
  for (const key of sections.remove ?? []) {
    const [begin, end] = PATCH_SECTIONS[key]
    text = stripSection(text, begin, end)
  }
  if (sections.workspaceDirectory !== undefined) text = stripWorkspaceRows(text)

  // 去掉摘段留下的多余空行，再按固定顺序拼回去（顺序固定 = 每次写出来的文件一样，便于对比）。
  const foreign = text.replace(/\n{3,}/g, '\n\n').trimEnd()
  const pieces: string[] = []
  if (foreign.length > 0 && foreign.trim() !== '[]') pieces.push(foreign)
  if (sections.workspaceDirectory !== undefined) {
    pieces.push([
      WORKSPACE_ROW,
      '  config:',
      `    documentsDirectory: ${JSON.stringify(sections.workspaceDirectory)}`
    ].join('\n'))
  }
  for (const [, body] of order) {
    if (body !== undefined && body.trim().length > 0) pieces.push(body.trimEnd())
  }
  return `${pieces.join('\n')}\n`
}

/**
 * 写覆盖层：**所有段落都从这里过**。
 *
 * 读回校验的判据是「这次要求写的每一段都在文件里」——缺一段就是失败，不许假装写成。
 */
export function applyBypassPatch(input: {
  dshHome: string
  profile?: string
  sections: BypassPatchSections
}): PatchWriteResult {
  const profile = input.profile ?? 'web'
  const file = join(input.dshHome, 'profiles', profile, 'cordis.patch.yml')

  let existing = ''
  try {
    if (existsSync(file)) existing = readFileSync(file, 'utf8')
  } catch (error) {
    return { status: `failed: read ${error instanceof Error ? error.message : String(error)}`, present: [] }
  }

  const next = assemblePatch(existing, input.sections)
  const requested: PatchSectionKey[] = []
  if (input.sections.presets !== undefined) requested.push('presets')
  if (input.sections.notice !== undefined) requested.push('notice')
  if (input.sections.dsbot !== undefined) requested.push('dsbot')
  if (input.sections.mcp !== undefined) requested.push('mcp')

  if (next === existing) return { status: 'unchanged', present: presentSections(existing) }

  const temp = `${file}.${process.pid}.tmp`
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(temp, next, 'utf8')
    renameSync(temp, file)
  } catch (error) {
    try { rmSync(temp, { force: true }) } catch { /* 清不掉不影响结果 */ }
    return { status: `failed: write ${error instanceof Error ? error.message : String(error)}`, present: presentSections(existing) }
  }

  // 读回校验：这次要求的段必须都在；缺了就报出来（别的位置丢没丢由调用方比对 present）。
  let readBack = ''
  try {
    readBack = readFileSync(file, 'utf8')
  } catch (error) {
    return { status: `failed: read-back ${error instanceof Error ? error.message : String(error)}`, present: [] }
  }
  const present = presentSections(readBack)
  const missing = requested.filter((key) => !present.includes(key))
  if (missing.length > 0) {
    return { status: `failed: read-back missing ${missing.join(',')}`, present }
  }
  return { status: 'written', present }
}

/** 读当前覆盖层文本（诊断与「有没有别人的覆盖行」判断用）。 */
export function readPatchText(dshHome: string, profile = 'web'): string {
  const file = join(dshHome, 'profiles', profile, 'cordis.patch.yml')
  try {
    return existsSync(file) ? readFileSync(file, 'utf8') : ''
  } catch {
    return ''
  }
}

/** 覆盖层里是否已经有某个条目的覆盖行（用于「用户改过的不覆盖」）。 */
export function hasEntryRow(text: string, entryId: string): boolean {
  const escaped = entryId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^-\\s*id:\\s*['"]?${escaped}['"]?\\s*$`, 'm').test(text)
}

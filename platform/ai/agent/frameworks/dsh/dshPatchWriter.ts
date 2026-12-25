/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * profile 覆盖层（`<DSH_HOME>/profiles/web/cordis.patch.yml`）的**共享标记段与只读助手**。
 *
 * 2026-12-05 真机事故：`welcomeNoticeVersion` 那一段在某次重写后整个消失（预览版说明又弹了），
 * 而同一份文件里 `workspace-controller` 出现了**两行**——四个写者（工作区目录 / 预置智能体 /
 * 首启说明 / MCP 端点，外加 ds-bot）各自读改写，谁也不知道别人刚写了什么。
 *
 * 现在各段由自己的写者原地替换标记段（`dshPresets` / `dshStartupNotice` / `dshDsBot` / `dshMcp`）；
 * 这里只保留它们共用的标记段定义与读取/诊断助手。旧的一体化拼装与写盘入口已无调用者，已删除。
 *
 * 覆盖它的界面/配置的地方照规矩写清：这是往它的覆盖层里插行；它升级后若改了 patch 语法，
 * 失效表现是「观潮的预置没生效」，而每次启动的 `dsh.patch` 日志会指出缺的是哪一段。
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** 每个标记段的起止；`key` 同时用作日志里的段名。 */
export const TOOL_SCOPE_BLOCK_BEGIN = '# ── 观潮工具收窄（scope preset + profile 插件；由观潮写入）──'
export const TOOL_SCOPE_BLOCK_END = '# ── 观潮工具收窄结束 ──'

export const PATCH_SECTIONS = {
  presets: ['# ── 观潮内置智能体（由观潮写入；改产品里的角色定义，不要手改这一段）──', '# ── 观潮内置智能体结束 ──'],
  notice: ['# ── 观潮首启说明（由观潮写入：旁路默认不显示它的产品说明）──', '# ── 观潮首启说明结束 ──'],
  dsbot: ['# ── 观潮出厂策略（ds-bot：关自升级、关遥测、关代码模式；由观潮写入）──', '# ── 观潮出厂策略结束 ──'],
  mcp: ['# ── 观潮平台能力（MCP；由观潮写入，每次启动更新端口与令牌）──', '# ── 观潮平台能力结束 ──'],
  toolScope: [TOOL_SCOPE_BLOCK_BEGIN, TOOL_SCOPE_BLOCK_END]
} as const

export type PatchSectionKey = keyof typeof PATCH_SECTIONS

/** 文件里现在有哪些段（诊断用；也是「本该有哪几段」的判据）。 */
export function presentSections(text: string): PatchSectionKey[] {
  return (Object.keys(PATCH_SECTIONS) as PatchSectionKey[]).filter((key) => {
    const [begin, end] = PATCH_SECTIONS[key]
    return text.includes(begin) && text.includes(end)
  })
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

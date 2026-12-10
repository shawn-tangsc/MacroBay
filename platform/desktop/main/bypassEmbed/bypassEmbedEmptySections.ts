/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 启动时清理**空且非内置**的侧栏分组（用户 2026-12-11：残留的 6 个组要自动清掉）。
 * 这里只判「能不能删」，请求在 `bypassEmbedDsBotRosterRun` 里发。
 *
 * 三条边界（缺一条都会删错）：
 *  - 该组下**没有任何 bot**（`sectionId` 引用）才删；有 bot 的一律不动；
 *  - **内置 12 个模块组**永不删；
 *  - 没有 id/名字的残缺行不猜，跳过。
 *
 * 幂等：删完下一轮不再命中；没有可删的不刷日志。
 */

export type SectionRow = Readonly<{ id: string; name: string }>

export function emptySectionTargets(input: Readonly<{
  sections: readonly SectionRow[]
  /** 现有 bot 的 sectionId（没有就是 undefined）。 */
  botSectionIds: readonly (string | undefined)[]
  builtinNames: readonly string[]
}>): SectionRow[] {
  const used = new Set(input.botSectionIds.filter((id): id is string => id !== undefined && id !== ''))
  const builtin = new Set(input.builtinNames)
  return input.sections.filter((section) =>
    section.id !== '' && section.name.trim() !== '' && !used.has(section.id) && !builtin.has(section.name))
}

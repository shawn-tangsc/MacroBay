/**
 * 框架无关能力门面：角色名册与预置的入口。
 *
 * 今天委托当前提供方（`frameworks/dsh`）；只做转发，不新增能力。
 */
export {
  DSH_DATA_GUARD,
  DSH_PRESETS,
  buildPresetBlock,
  chiefPersona,
  ensureAgentPresets
} from '../frameworks/dsh/dshPresets'
export { ENABLED_ROSTER_IDS, buildRosterPlans } from '../frameworks/dsh/dshDsBotRoster'

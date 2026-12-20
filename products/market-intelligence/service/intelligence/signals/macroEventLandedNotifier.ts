/** 产品旧路径转发壳（2026-12-20）：宏观事件落地通知已迁入 `capabilities/event-watch/signals/`。 */
export {
  MACRO_EVENT_LANDED_PRODUCER_ID, buildMacroEventLandedRequest, macroEventLandedPolicy,
  notifyMacroEventLandings, selectLandedReleases,
  type LandedReleaseFilter, type LandingSelection, type MacroEventLanding,
  type MacroEventLandedSubmit, type MacroEventLandedTrace
} from '@capabilities/event-watch'

/**
 * briefing 能力的渲染层公开入口（`@capabilities/briefing/ui`）。
 *
 * 只给渲染层：主进程 import 会被构建守卫拦下；跨根只走这里，不深引 `settings/`（G3）。
 * 本批（S8）转出日报设置屏与它配套的页面事实 hook。
 */
export {
  DailyBriefingSettingsPanel,
  type BriefingScreenState,
  type BriefingSection
} from '../settings/DailyBriefingSettingsPanel'
export { useBriefingSettingsFacts } from '../settings/useBriefingSettingsFacts'

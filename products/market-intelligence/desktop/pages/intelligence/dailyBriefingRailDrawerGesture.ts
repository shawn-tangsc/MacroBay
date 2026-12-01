import { ANALYSIS_DRAWER_DRAG, wheelGesture, type WheelSession } from './analysisDrawerDrag'

/**
 * 日报页的左抽屉（期次列表）——**只放判据**，画在 `DailyBriefingRailDrawer.tsx`。
 *
 * 手势不另起一套：阈值、横向占比、同一段手势的间隔全部来自 `analysisDrawerDrag.ts` 的
 * `ANALYSIS_DRAWER_WHEEL` 与 `wheelGesture`（「AI 分析与舆情」抽屉用的同一份）。这里只做**镜像**：
 * 那个抽屉是「手指往左滑开右边」，日报这个是「手指往右滑开左边」。两处各写一份 40/1.5，
 * 下一个人改一处必错——所以常量一个都不复制。
 */

/**
 * 一次 wheel 该不该开/关左抽屉。
 *
 * `wheelGesture` 只回答「到没到阈值、方向是哪个符号」，方向语义留在这里。**符号口径与右抽屉同一份**：
 * 自然滚动下「手指往右滑 = `deltaX < 0`」（`useAnalysisDrawerWheel.ts:8` 写的是「手指往左滑 =
 * `deltaX > 0`」，同一条，反过来即得）。所以**左抽屉 = 往右滑 = direction < 0 时开**。
 * 到阈值的那一发由调用方 `preventDefault()`，之前不拦——页面照常滚。
 */
export function leftDrawerWheelAction(
  session: WheelSession | undefined,
  input: Readonly<{ deltaX: number; deltaY: number; now: number; open: boolean }>
): Readonly<{ session?: WheelSession; action: 'open' | 'close' | 'none' }> {
  const decision = wheelGesture(session, input)
  if (!decision.fired || decision.session === undefined) return { ...(decision.session === undefined ? {} : { session: decision.session }), action: 'none' }
  const direction = decision.session.direction
  // 方向镜像：往右滑（deltaX < 0 → direction < 0）打开左抽屉，往左滑收起。
  // 横向可滚容器里整段不抢，由监听器判。
  if (direction < 0 && !input.open) return { action: 'open' }
  if (direction > 0 && input.open) return { action: 'close' }
  return { action: 'none' }
}

/** 抽屉宽：平台抽屉档位里的 `narrow`（420）。不拿正文栏上限当档位。 */
export const RAIL_DRAWER_WIDTH = 420

/** 松手吸附：与平台抽屉同一条线（宽 ÷ 3）。 */
export const RAIL_DRAWER_SNAP_RATIO = 3

/**
 * 哪一档把期次列表收进抽屉：**两档都收**（Chief 2026-12-01 定：宽档也允许临时收起看全幅）。
 * 所以这不是断点判断，是「抽屉开着就收起」——列表只有一个家，不许两处同时渲染同一份。
 */
export function railSlotVisible(drawerOpen: boolean): boolean {
  return !drawerOpen
}

/** 起手区域：指针拖拽只认左缘这么多像素——与右抽屉同一个常量，不另写一个数。 */
export const RAIL_DRAWER_EDGE_WIDTH = ANALYSIS_DRAWER_DRAG.edgeWidth

import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'

import { Drawer } from '@platform/ui/components/drawer'
import { resolvePanelText } from '@platform/ui/components/side-panel'
import { fillLabelParams } from '@platform/ui/components/textKeyParams'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { useProductTextKey } from '../../../shared/i18n/productTextKey'

/**
 * The event detail as a **platform drawer** — the shell only, no styles of its own.
 *
 * 用户 2026-11-11：承载方式从「新页面 / 独立详情」改成抽屉，**里面的样子必须和原来一模一样**。
 * 所以这里不摆任何字段：正文仍是 `CalendarDetailSurface` 那一份（`EconomicCalendarEventDetail`），
 * 这个文件只决定它被装进哪只抽屉——`contentPadding: 'flush'` 不引入新内距，标题沿用同一把键，
 * 宽度归平台四档（`size="large"` 640，超宽屏 `94vw` 由组件里那张表定，调用点不写宽度）。
 *
 * **为什么是 `modal`**（用户 2026-11-26 改口）：原先的 `inline` 让日历留在背后、可点，理由是
 * 「打开详情是对着日历读」。用户真机上推翻了这一条——「事件详情的抽屉外是需要 mask 的」，
 * 背后（包括指标抽屉）不许再能被点。所以这一档改成平台抽屉的 `modal`：遮罩、点遮罩关闭、
 * Esc、焦点锁定全部由平台抽屉给，调用点不写一份。
 *
 * 焦点归还仍归**宿主**（`returnFocusTo`）：抽屉打开会把焦点挪进面板，关闭后焦点不能留在已卸载的
 * 面板上，要还给「被点的那一行」。抽屉自己不去猜锚点：那一行在日历页和看板卡上不是同一个元素。
 *
 * 覆盖层（不进流）由 `economicCalendar.css` 的 `.mi-calendar-detail-layer` 给：抽屉是绝对定位的
 * 覆盖层而不是网格子项，所以开/关不会改变七列周视图的列宽（R34）。
 */

/**
 * **一档形态，调用点不许各写一份**：`modal`（带遮罩）+ `left`（留在左缘）+ `large`（宽度四档之一）
 * + `push: false`（这一层自己不去推它的子层）。
 *
 * 这一档同时决定日历页与指标抽屉里的事件详情（两条入口共用本组件）：两处都有遮罩、都在左缘。
 * 只想要其中一处换边或缺遮罩，就得开第二档——那是另一个决定。
 *
 * `side` 是几何轴、`mode` 是语义轴，两者正交：两种模式都能左置（`<Drawer mode="modal" side="left" />`
 * 就是这一档的用法），所以这里没有「只在某种模式下才生效」的项。
 */
export const CalendarDetailPanelPolicy = Object.freeze({
  mode: 'modal' as const, side: 'left' as const, size: 'large' as const,
  /**
   * **`push: false` 是契约对齐，不是「主抽屉被推」那件事的解。**（2026-11-26 实测，rc-drawer 7.3）
   *
   * 机制：子抽屉打开时只**通知**父级「push」，平移距离取的是**被推那一只（父抽屉）自己的**
   * `pushDistance`。实测矩阵——外层默认 + 内层默认 → 外层 `translateX(-180px)`；
   * **外层 `push={false}` → 不推**；**内层 `push={false}` + 外层默认 → 仍然 `-180px`**。
   *
   * 所以：主抽屉的位移归**它自己**的 `push`（`MacroIndicatorDrawer` 那处已经传了 `false`，
   * 守卫在 `MacroIndicatorDrawer.test.tsx` 的「does not shift the indicator drawer」）；
   * 这一条只保证**本层再嵌套子层时**不去推它们。写成「详情层必须交 `push=false` 才能防止主抽屉
   * 被推」是错的，下一个人会据此删掉外层那条而让错位复发。
   *
   * 收进这一档而不是让调用点各写一份：喊一声「详情层」就该得到这个行为，将来多一个入口也不会忘。
   */
  push: false as const
})

/** One title for both entry points (this page and the dashboard's calendar card). */
const DETAIL_TITLE_KEY = 'pages.intelligence.portal.calendar.details.title'

/**
 * 播报句沿用平台侧面板那一句（「当前显示：{title}（{when}）」）：同一件事只有一句文案，
 * 抽屉换了个壳不换说法。键由 `resolvePanelText` 解析，不在这里写句子。
 */
const SHOWING_KEY = 'ui.panel.showing' as const

/** 播报去抖：连点三条只播最后一条。 */
const ANNOUNCE_DEBOUNCE_MS = 400

export function CalendarInspector({ open, contentId, when, onClose, returnFocusTo, children }: {
  open: boolean
  contentId?: string
  when?: string
  onClose: () => void
  /**
   * 焦点归还：抽屉关闭时把焦点还给「被点的那一行」。**由宿主给**——那一行在本页是日历的行，
   * 在看板是卡上的行，抽屉不猜。不给就只关闭。
   */
  returnFocusTo?: (contentId: string) => HTMLElement | null
  children: ReactNode
}): ReactElement | null {
  const resolveText = useProductTextKey()
  // 播报：焦点移进面板时读屏未必会念「内容换了」，所以由抽屉自己播一句，只播标题与时刻。
  // 按 `contentId` 判重（标题只用来播）：同一场会议一天两行，按标题判重就会漏播。
  const [announcement, setAnnouncement] = useState('')
  const announcedId = useRef<string | null>(null)
  const showingLabel = resolvePanelText(useShellLanguage(), SHOWING_KEY)
  const titleRef = useRef('')
  titleRef.current = resolveText(DETAIL_TITLE_KEY)
  useEffect(() => {
    if (!open) {
      // 重开是新的一轮：复位门闩，否则关闭再打开同一条会一声不响。
      announcedId.current = null
      return
    }
    if (contentId === undefined) return
    if (announcedId.current === contentId) return
    const timer = setTimeout(() => {
      announcedId.current = contentId
      setAnnouncement(fillLabelParams(showingLabel, { title: titleRef.current, when: when ?? '' }))
    }, ANNOUNCE_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [open, contentId, when, showingLabel])

  // 关闭时归还焦点。`contentId` 在宿主的关闭回调里已经被清掉，所以这里记最后一次显示的那条。
  const lastContentId = useRef<string | undefined>(undefined)
  if (open && contentId !== undefined) lastContentId.current = contentId
  const wasOpen = useRef(open)
  useEffect(() => {
    const closed = wasOpen.current && !open
    wasOpen.current = open
    if (!closed) return
    const id = lastContentId.current
    lastContentId.current = undefined
    if (id === undefined) return
    returnFocusTo?.(id)?.focus()
  }, [open, returnFocusTo])

  // 没有身份就没有抽屉：缺少 id 或时刻，播报说不出「哪一条变了」，一只静默换内容的抽屉
  // 正是这条策略要防的失败。
  if (!open || contentId === undefined || when === undefined) return null
  return (
    <div className="mi-calendar-detail-layer" data-calendar-detail-layer>
      <Drawer
        className="mi-calendar-detail"
        contentPadding="flush"
        header="titled"
        mode={CalendarDetailPanelPolicy.mode}
        onClose={onClose}
        open
        resolveText={resolveText}
        side={CalendarDetailPanelPolicy.side}
        size={CalendarDetailPanelPolicy.size}
        push={CalendarDetailPanelPolicy.push}
        titleKey={DETAIL_TITLE_KEY}>
        {/* 只给读屏：视觉上不占位，也不该被发现「这里多了一行」。 */}
        <span aria-live="polite" className="drawer__sr-only" role="status">{announcement}</span>
        <div className="mi-calendar-detail-container" data-calendar-detail-container>{children}</div>
      </Drawer>
    </div>
  )
}

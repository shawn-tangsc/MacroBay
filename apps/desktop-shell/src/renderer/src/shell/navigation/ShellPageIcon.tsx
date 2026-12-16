import { useState } from 'react'

import type { ReactElement } from 'react'
import type { LucideIcon } from 'lucide-react'

import avatar1x from '@avatars/chief-avatar-nav-1x.jpg?url'
import avatar2x from '@avatars/chief-avatar-nav-2x.jpg?url'

/**
 * 菜单与页签上「这一页用谁的图」——**一处定义**，两处读（用户 2026-12-14：
 * 「用小道童的头像做菜单icon」）。
 *
 * 为什么不做两套：左侧图标菜单与页签各写一份，就会出现「侧栏是头像、页签还是那道波形」
 * 这种半截改动。键是工作区页 id（`bypass` 就是 `nav.bypass` 那一页）。
 *
 * 位图按设备像素比给两档：槽位最大 17px（侧栏），1x 用 32px、2x 用 64px —— 都大于槽位，
 * 缩下来不会糊；`512` 的原图不参与，128px 的槽位也用不上它（白解一张大图）。
 */
const PAGE_AVATARS: Record<string, Readonly<{ src: string; srcSet: string }>> = {
  bypass: { src: avatar2x, srcSet: `${avatar1x} 1x, ${avatar2x} 2x` }
}

/** 这一页有没有自己的图（没有就照旧用 lucide 图标）。导出给用例与调用点判空。 */
export function pageAvatar(pageId: string): Readonly<{ src: string; srcSet: string }> | undefined {
  return PAGE_AVATARS[pageId]
}

export type ShellPageIconProps = Readonly<{
  /** 工作区页 id；没有配图时退回 `icon`。 */
  pageId: string
  icon: LucideIcon
  /** 槽位尺寸（侧栏 17 / 页签 14）：图与图标共用同一个数，不另立一套档。 */
  size: number
  strokeWidth?: number
}>

/**
 * 有图就用图、没有就用图标；**图加载失败立刻退回图标**，绝不把空槽留在菜单上。
 *
 * 裁圆与 `cover` 走 `.shell-page-avatar`（与 Agent 浮钮同一形态），组件不写像素尺寸以外的样式。
 * `alt=""` + `aria-hidden`：这一格的可见名字来自所在菜单项/页签的文案（同一个 `nav.bypass` 键），
 * 图上再念一遍就是读两遍；图是装饰，名字仍只从文案键来。
 */
export function ShellPageIcon({ pageId, icon: Icon, size, strokeWidth = 1.8 }: ShellPageIconProps): ReactElement {
  const avatar = pageAvatar(pageId)
  const [failed, setFailed] = useState(false)
  if (avatar === undefined || failed) return <Icon size={size} strokeWidth={strokeWidth} aria-hidden="true" />
  return (
    <img
      className="shell-page-avatar"
      src={avatar.src}
      srcSet={avatar.srcSet}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      data-page-avatar={pageId}
      onError={() => setFailed(true)}
    />
  )
}

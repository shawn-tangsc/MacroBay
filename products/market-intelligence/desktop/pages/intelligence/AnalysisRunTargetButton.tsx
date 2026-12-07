import { Button } from 'antd'
import { ChevronDown, RefreshCw } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'

import { IconButton } from '@platform/ui/components/icon-button'
import { LoadingSpinner } from '@platform/ui/components/loading'
import { ContextMenu, type MenuAnchor, type MenuItem } from '@platform/ui/components/menu'

import { ANALYSIS_RUN_TARGET_KEYS, type AnalysisRunTargetKey } from '../../../contracts/analysisRunTargets'
import { analysisPosterModuleBadges, analysisPosterNonModuleBadges } from './analysisPosterBadges'

/**
 * 「立即分析」那颗按钮 + 它的链路下拉（用户 2026-12-07 09:5x：点立即分析要能选跑哪一档）。
 *
 * 三条口径：
 * 1. **五档，来自契约**（`ANALYSIS_RUN_TARGET_KEYS`）：子鼠、寅虎、未羊、戌狗、酉鸡。辰龙与申猴
 *    故意不在里面——前者要绑一场具体发布，后者按新闻条目触发，空跑都没有意义；守卫钉住。
 * 2. **默认项就是原行为**：选酉鸡（定时盘口）不带模块，与加下拉之前逐字一致。
 * 3. **每一项是「生肖徽记 + 名称」**：徽记从时间轴同一张表取（`analysisPosterBadges`，不新画），
 *    名称走 i18n；菜单本身用平台 `ContextMenu`（键盘、Esc、视口内夹取、焦点归还都是它的）。
 *
 * 焦点：菜单关闭后回到这颗按钮（`ContextMenu` 的约定：调用方卸载并还焦点）。
 */
export type AnalysisRunTargetText = Readonly<{
  /** 菜单自己的可访问名。 */
  aria: string
  /** 五档各自的名称（徽记由组件按同一张徽记表取，不重复写进文案）。 */
  options: Readonly<Record<AnalysisRunTargetKey, string>>
}>

const LABEL_KEY_PREFIX = 'pages.intelligence.portal.analysisTimeline.runTarget.'
const ARIA_LABEL_KEY = `${LABEL_KEY_PREFIX}aria`

/** 这一档的生肖徽记：模块档查模块表，定时盘口查非模块表——与时间轴行首那枚同一个来源。 */
function badgeEmojiOf(target: AnalysisRunTargetKey): string {
  return target === 'scheduledOpen'
    ? analysisPosterNonModuleBadges.scheduledOpen.emoji
    : analysisPosterModuleBadges[target].emoji
}

export function AnalysisRunTargetButton(props: Readonly<{
  /** 按钮上的字（「立即分析」）：它在时间轴文案里本来就有，不在这份下拉文案里重复一遍。 */
  label: string
  text: AnalysisRunTargetText
  inFlight: boolean
  onRun: (target: AnalysisRunTargetKey) => void
  size?: 'small' | 'middle'
  variant?: 'default' | 'text'
}>): React.ReactElement {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
  const menuTriggerRef = useRef<HTMLButtonElement | HTMLAnchorElement | null>(null)

  const items: readonly MenuItem[] = ANALYSIS_RUN_TARGET_KEYS.map(target => ({
    key: target,
    labelKey: `${LABEL_KEY_PREFIX}${target}`
  }))

  const resolveText = useCallback((key: string): string => {
    if (key === ARIA_LABEL_KEY) return props.text.aria
    const target = ANALYSIS_RUN_TARGET_KEYS.find(candidate => `${LABEL_KEY_PREFIX}${candidate}` === key)
    return target === undefined ? '' : `${badgeEmojiOf(target)} ${props.text.options[target]}`
  }, [props.text])

  /** 菜单从按钮**下方**弹出（左下角锚点）；`ContextMenu` 自己按实际尺寸夹进视口。 */
  const openMenu = (): void => {
    const rect = menuTriggerRef.current?.getBoundingClientRect()
    if (rect === undefined) return
    setAnchor({ x: rect.left, y: rect.bottom + 4 })
  }

  const closeMenu = (): void => {
    setAnchor(null)
    menuTriggerRef.current?.focus()
  }

  return <>
    {/* 「立即分析」照旧：点它直接跑默认的酉鸡（读者最常用的那一下必须仍然只有一次点击）。 */}
    <Button
      aria-busy={props.inFlight || undefined}
      disabled={props.inFlight}
      icon={props.inFlight ? <LoadingSpinner size="sm" /> : <RefreshCw aria-hidden="true" size={14} />}
      onClick={() => props.onRun('scheduledOpen')}
      size={props.size}
      type={props.variant}
    >{props.label}</Button>
    {/* 箭头是**独立**的一颗：左半边执行、右半边弹菜单的拆分按钮会让读者以为整颗都是菜单。 */}
    <IconButton
      ariaLabelKey={ARIA_LABEL_KEY}
      disabled={props.inFlight}
      expanded={anchor !== null}
      hasPopup="menu"
      icon={ChevronDown}
      onSelect={openMenu}
      ref={menuTriggerRef}
      resolveText={(key: string) => (key === ARIA_LABEL_KEY ? props.text.aria : '')}
      size="sm"
      variant="plain"
    />
    <ContextMenu
      anchor={anchor}
      ariaLabelKey={ARIA_LABEL_KEY}
      items={items}
      onClose={closeMenu}
      onSelect={(key) => {
        const target = ANALYSIS_RUN_TARGET_KEYS.find(candidate => candidate === key)
        if (target !== undefined) props.onRun(target)
      }}
      open={anchor !== null}
      resolveText={resolveText}
    />
  </>
}

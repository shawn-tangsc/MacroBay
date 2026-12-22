import { AlertTriangle, Info, OctagonAlert } from 'lucide-react'

import type { ReactNode } from 'react'

/**
 * 行内提示条（平台唯一）：把「这句话是什么性质」画出来，而不是塞一行灰字。
 *
 * 三档语义，颜色与角色都绑死在档位上（调用方不再自己挑颜色）：

 * - `info`：中性（提示、说明性状态）——`role="status"`
 * - `caution`：**黄色**（`--caution`）：「配置不完整，功能降级但不报错」——`role="status"`
 * - `danger`：**红色**（`--danger`）：保存失败、读失败——`role="alert"`
 *
 * 三条硬规矩：
 * 1. **不是浮层、不可关闭**：它跟随状态在位，状态没了它就不渲染；
 * 2. 默认文案一行（过长由 CSS 压短）；需要完整显示长句时传 `wrap`（2026-12-22 §12），
 *    容器随内容增高、图标/动作对齐首行。细节仍可进 ⓘ / popover；
 * 3. 颜色只走 token，不写字面色值；图标左侧一颗 16，与文字间距 8。
 *
 * **能力边界（界面设计 2026-12-15 复核时定）：本组件不收 `className`。**
 * 需要整行宽、或要在栅格里跨列/跨行时，由调用方在**外面包一层容器**承担布局，提示条本身仍是本组件。
 * 理由与 `bodyClassName` 那一类口子相同：外观与内距归组件，布局归调用点——一旦放开类名，
 * 第二个「内距来源」就有了。
 */
export type InlineNoticeTone = 'info' | 'caution' | 'danger'

const ICONS = { info: Info, caution: AlertTriangle, danger: OctagonAlert } as const

export function InlineNotice({ tone, children, action, resolveText, wrap = false }: Readonly<{
  tone: InlineNoticeTone
  /** 一句话（已解析好的文案）。 */
  children: ReactNode
  /**
   * 右侧的动作（**真的导航或动作**，不许传空函数——那是假控件）：
   * 例如「搜索源没配 → 去配置」。文字按钮、垂直居中，`danger` 档也不染成主色按钮。
   */
  action?: Readonly<{ labelKey: string; onSelect: () => void }>
  /** 只用于解析 `action.labelKey`；不给就原样显示键（调用方应总给）。 */
  resolveText?: (key: string) => string
  /** 长句换行（默认 false = 现行单行省略）；只加 `inline-notice--wrap` 修饰类，仍不收 className。 */
  wrap?: boolean
}>): React.ReactElement {
  const Icon = ICONS[tone]
  const role = tone === 'danger' ? 'alert' : 'status'
  const className = ['inline-notice', `inline-notice--${tone}`, wrap ? 'inline-notice--wrap' : undefined]
    .filter(Boolean)
    .join(' ')
  return <div className={className} data-inline-notice={tone} role={role}>
    <Icon aria-hidden="true" size={16} />
    <span className="inline-notice__text">{children}</span>
    {action === undefined ? null : (
      <button className="inline-notice__action" onClick={action.onSelect} type="button">
        {resolveText === undefined ? action.labelKey : resolveText(action.labelKey)}
      </button>
    )}
  </div>
}

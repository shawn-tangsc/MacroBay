import { Segmented } from '@platform/ui/components/segmented'

import type { OpenInterestWindow } from '../../../../contracts/openInterestHistory'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import type { PositioningPanelText } from './positioningText'

/**
 * 卡头的 7 天 / 24 小时切换（从 `PositioningPanel` 抽出来，2026-12-09）。
 *
 * One Tab reaches the group; the arrow keys move focus and Enter/Space picks. Both options and
 * the group's own name are keys, so the sentences never live in a component file.
 */
export function WindowTabs({ window, onWindowChange, text }: Readonly<{
  window: OpenInterestWindow
  onWindowChange: (window: OpenInterestWindow) => void
  text: PositioningPanelText
}>): React.ReactElement {
  const resolveText = useProductTextKey()
  return (
    <div className="mi-positioning-panel__tabs">
      <Segmented
        value={window}
        items={[
          { value: '7d', labelKey: 'pages.intelligence.portal.dashboard.positioning.window7d' },
          { value: '24h', labelKey: 'pages.intelligence.portal.dashboard.positioning.window24h' }
        ]}
        ariaLabelKey="pages.intelligence.portal.dashboard.positioning.windowGroup"
        resolveText={resolveText}
        onChange={value => onWindowChange(value as OpenInterestWindow)} />
    </div>
  )
}

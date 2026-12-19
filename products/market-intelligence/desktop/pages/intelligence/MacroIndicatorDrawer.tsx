/**
 * 产品转发壳（W3 第⑥层 `macro-research`）：抽屉本体已搬入
 * `capabilities/macro-research/ui/macro-indicator/MacroIndicatorDrawer.tsx`，这里原样再导出；
 * 产品挂载位把 `macroIndicatorDrawerSlots` 作为 `slots` 传进去，旧路径一行不改。
 * 样式表 `macroIndicatorDrawer.css` 暂留产品（第⑤笔随用例一起搬），这里保留副作用导入以免丢样式。
 */
import './macroIndicatorDrawer.css'

export * from '@capabilities/macro-research/ui'
export { macroIndicatorDrawerSlots } from './macroIndicatorDrawerSlots'

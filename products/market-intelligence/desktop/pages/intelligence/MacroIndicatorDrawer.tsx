/**
 * 产品转发壳（W3 第⑥层 `macro-research`）：抽屉本体与样式表已搬入
 * `capabilities/macro-research/ui/macro-indicator/`，这里原样再导出；
 * 产品挂载位把 `macroIndicatorDrawerSlots` 作为 `slots` 传进去，旧路径一行不改。
 */
export * from '@capabilities/macro-research/ui'
export { macroIndicatorDrawerSlots } from './macroIndicatorDrawerSlots'

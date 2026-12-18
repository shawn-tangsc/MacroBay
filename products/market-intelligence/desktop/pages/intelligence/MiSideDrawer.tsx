/**
 * 迁移期转发：侧抽屉壳已搬进 `platform/ui/components/side-drawer`（类名 `side-drawer*`，
 * 层序与遮罩浓度读平台样式变量）。这里只有一行转发，不是第二套实现。
 *
 * 为什么还留这一层：驾驶舱那条链按 `DerivativesUiRuntime.sideDrawer` 注入壳，而注入点在另外两处
 * 正被别的批次改动的文件里（`cockpitUiRuntime.ts` / `cockpitTestUi.ts`）。那批落地时改成直接
 * import 平台件，这个文件随之删掉。
 */
export { SideDrawer as MiSideDrawer } from '@platform/ui/components/side-drawer'

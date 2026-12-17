/**
 * data-sources 的**渲染层公开入口**（`@capabilities/data-sources/ui`）。
 *
 * 只有产品渲染层与壳的渲染层入口可以 import；主进程只走 `capabilities/data-sources/index.ts`。
 * 这里只转出配置页组件与它们自己的样式，不做注册、不写组件。
 */
export {}

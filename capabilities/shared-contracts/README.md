# shared-contracts（跨能力共享契约）

只放**纯形状与纯函数**：类型、闭集字符串、策略常量、判定函数。没有 manifest（注册表扫描按无 manifest
跳过），跨根引用只经 `index.ts`，包内文件按相对路径引用。

## 允许

- 纯类型与**判别式联合**（如 `SignalAnalysisBadge`：`reasonDomain` 与 `reason` 绑在同一支上，不许脱钩）；
- **闭集字符串**（枚举数据维度：失败码、原因域、状态词），值必须对应一张真实存在的表或一段真实判定；
- 纯函数与策略常量（`moduleSignalReadPolicy`、`isSignalWindow`、`signalAnalysisBadgePolicy`）；
- 契约版本与上限常量（`moduleSignalContract`）。

## 不允许

- **服务类形状**：Store、带方法的读写口、带副作用的 view（账本行、运行状态、IPC 客户端）；
- 任何 `node:` / SQLite / IPC / React / antd 依赖；
- 产品概念：产品 id、产品名、菜单与路由。

## 判据

删掉 `products/` 与 `apps/` 之后本目录仍能编译；`Store` 字样 0 命中；新增的原因域值必须写明它对应的
表名，没有表就不加值。

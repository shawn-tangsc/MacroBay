# event-watch（丑牛 · 事件监听台）

迁移中（G11-2）：`application/marketEventStore`、`application/officialCalendarAvailability`、`schema/marketEvent`、`adapters/metricParsers/blsReleaseCalendar` 与 `ui/blsIcs/*` 已从 `capabilities/data-sources` 搬入。
- 运行时入口 `index.ts`：事件存储、事件形状、官方日历腿判读、BLS 发布日程；不含 `.tsx`/CSS（主进程可 import）。
- 渲染层入口 `ui/index.ts`（`@capabilities/event-watch/ui`）：BLS ICS 导入动作/对话框/hook；只给渲染层。
- `blsEconomicSeriesParser` 暂经 `derivedReleaseCalendarPort` 使用本包实现（G11-3 随 macro-research 搬走后删除该临时端口）。
- `capability.manifest.ts` 与 lead agent 后补。

维护者：殿开发。

# Bot 能力清单（capability-map）

> **谁取什么、从哪个读口取**的索引。这本随包走（技能目录被整目录打进包），运行时读得到。
>
> 分工（同一事实只写一处）：
> - **每个工具返回什么字段、取不到时什么状态词**——以工具自己的说明为准（`capabilityCatalog.ts` 的 `description`），本表只写一句话摘要；
> - **谁能取什么**——以角色表 `agentRoles.ts` 的 `toolIds` 为准，本表据此整理；
> - 本表只解决「这一单该找谁、用哪个读口」。

## 表（14 行）

| 角色 | 这次取什么 | 只读工具 | 返回字段（摘要，细节看工具说明） | 取不到时的状态词 | 最后核对时间 |
|---|---|---|---|---|---|
| 申猴 | 一条新闻的判读 | `get_news_material(itemId)`，无 id 时 `title`＋`publishedAt`（标题完全相等、±60 秒） | 判读十二项（事件类／实体／量级／系统性／敏感度／谁最关心／这条是什么／影响市场／传导／读数核对／失效条件／经济影响／判读时间）＋ `itemId`／`judgedAt`／`failedFields` | `unavailable` 带 reason 原样：`material-not-found`（没有这条素材）／`material-unreadable`（读不到素材库：<原因>）／`item-not-found`（找不到这条素材，命中 0 条或多条都不挑）／`news-store-unreadable`（读不到新闻库：<原因>）／`input-required`（缺 id 也没给标题+时间） | 2026-12-14 |
| 申猴 | 标题／来源／时间／正文摘录（只用来核对） | `get_news_sentiment_item` | 浅字段（另有一个「多空」历史字段，已作废、不许当判定用）＋ `itemId` | `unavailable` 带 `itemId` 原样，**没有 reason 码**：「这条没有」与「读口没接线」分不出来 → 只能写读不到，不许写「没有这条新闻」；`itemId` 必填（来自 `query_news_sentiment` 的返回） | 2026-12-14 |
| 子鼠 | 某标的行情／状态 | `get_cross_asset_snapshot`；`get_macro_market_snapshot` | 收益曲线、相对收益与口径；美元指数与黄金最新价 | `available／stale／unavailable／source-disabled` ＋ 原因 | 2026-12-13 |
| 酉鸡 | 已有分析结论（已发布） | `get_latest_conclusion` | 方向、摘要、成立条件、推翻条件、反证 | `empty` ＋ `no-published-conclusion` | 2026-12-13 |
| 寅虎 | 情绪面读数 | `get_daily_pulse`（恐惧贪婪那行） | 读数＋状态、窗口、观测时间 | 四态原样，不补 0、不沿用上一值 | 2026-12-13 |
| 未羊 | 资金面读数 | `get_daily_pulse`（资金费率／稳定币／ETF 净流三行） | 同上 | 同上 | 2026-12-13 |
| 丑牛 | 宏观日程／日历 | `query_macro_calendar` | 日历条目：名称、日期与时刻、还剩多久；官方／市场两侧各带 source 与 surprise | 某一侧不可用 → 该侧 `unavailable` 并写进 `caveats`，另一侧照常；`events` 空＝两侧都没条目（不是「当天没有数据发布」） | 2026-12-14 |
| 戌狗 | 合约：资金费率（含历史） | `get_funding_rate_history` | 时间序列（窗口、各时点）＋ `state`／`asOf`／`failureCode` | 四态（available／stale／unavailable／source-disabled）＋ `failureCode` | 2026-12-14 |
| 戌狗 | 合约：持仓名义额（含历史） | `get_open_interest_history` | 时间序列（窗口、各时点）＋ `state`／`asOf`／`failureCode` | 四态 ＋ `failureCode`（读不到给原因，不返回空序列） | 2026-12-14 |
| 戌狗 | 资金面卡整刻读数（稳定币／ETF／杠杆） | `get_capital_conditions_snapshot` | 该时刻各档读数＋ `state`／`asOf`／`failureCode` | 四态 ＋ `failureCode`（不返回空数组） | 2026-12-14 |
| 戌狗 | 多空比／分化 | `get_market_divergence` | 多空与分化读数＋ `state`／`asOf`／`failureCode` | 四态 ＋ `failureCode`；某条腿读不到保留它自己的状态，不与「背离不存在」合并 | 2026-12-14 |
| 辰龙 | 政策路径（FOMC） | `get_policy_path` | 目标区间、会议日期与剩余天数、预测市场定价、SEP 路径、票型 | `staleness`＝live／delayed／stale／unavailable（报价新鲜度）；字段缺＝该字段缺席，不是 0 | 2026-12-14 |
| 辰龙 | 传导判断 | **无此读口（待补）** | 缺：传导判断本身没有读口；`get_market_analysis_context` 只是已冻结的五域事实 | `读不到传导：无此读口（待补）`——辰龙线答应补 | 2026-12-13 |
| — | 出处／证据摘录 | `get_evidence_excerpt` | 某条证据在 asOf 的摘录（`excerpt` 按上限与 asOf 截断）＋ `caveats` | `excerpt` 缺席＋caveat `evidence-not-visible-as-of`（那一刻看不到，不是没有）；不给引用就不挑最近一条 | 2026-12-14 |

## 维护规矩

1. **工具名必须能在代码里核到**（`handlerRegistry.ts` 的 `read(...)` 或 `capabilityCoverage.ts` 的 `exposed('…')`）；核不到的不许进表。
2. **「读不到」和「没有」是两态**：读不到必须带原因；确实没有才写没有，两者不许合并。
3. **「无此读口（待补）」的行要留着**：写清缺哪个字段、谁答应补。
4. 每行带最后核对时间；**超过 30 天没复核**的标「待复核」。
5. **别处不许复制本表**：技能、流程、任务卡只写「按《Bot 能力清单》取数」，指向本文件。

## 变更记录

| 日期 | 一句话 |
|---|---|
| 2026-12-13 | 建立：从《梳理素材》技能正文抽出。14 行；戌狗四个合约读口拆开；辰龙传导待补。 |
| 2026-12-13 | 用户定：像技能那样放技能目录随包走；返回字段以工具说明为准，谁能取以角色表为准。 |
| 2026-12-13 | 按 Chief 口径恢复（`8b1df471a` 的删除撤回）：md 与代码描述并存，只挂苍鳞。 |

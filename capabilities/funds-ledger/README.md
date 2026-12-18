# funds-ledger（未羊 · 资金账房）

G11-4 已落：`sources/` 持有 ETF 源策略（`cryptoEtfSourcePolicy`）、刷新节奏（`cryptoEtfRefreshSchedule`）
与 DeFiLlama TVL 解析器（`defillamaParser`）及其响应夹具；公开入口只从包内导出，不再转发 `capabilities/data-sources`。

待搬（W1 后续批次）：`capital-conditions` 19 + `etf` 10 域代码、资金卡与资金详情 UI。
产品侧自留一份 DeFiLlama 夹具副本（`application/fixtures/`），产品测试不读能力包内部目录。

维护者：殿开发。

# 期权到期链夹具（2026-11-26）

`options-expiry-chain-2026-11-26.json` 是两次 `get_book_summary_by_currency`（BTC / ETH，kind=option）
在 **2026-11-26T02:16:00Z** 的真实响应，裁成复算结论所需的三个字段（`instrument_name` / `open_interest`
/ `underlying_price`）。

用途：让用例**从原始链独立复算**「到期日 → 规模 → 全链分母 → 当月最大 → 三态」，与方案 §12 的表逐格对齐，
而不是把结论写死成常量。

## 第二轮：`…-round2-without-1127.json`（**人工构造**）

`options-expiry-chain-2026-11-26-round2-without-1127.json` **不是源原始响应**：它是从上面那份原样复制、
只删掉到期日 **2026-11-27** 全部合约（BTC 136 条 / ETH 120 条）得到的，专门用来凑出「至少两轮」，
让 §13.11「11-27 之后的轮里没有它 → 金额照出、结论仍来自它自己那一轮」跑得起来。文件里的 `note`
也写着这件事。真实第二轮等 `get_instruments` 联通后重采替换，替换时删掉这份、只留两份真响应。

**两份都缺 `contract_size` / `settlement_period`**（在 `get_instruments` 响应里，本夹具未含），所以**只能
复算到「按天全档合计」与三态，不能复算「每档一行」的拆分**、也不能复算 `series`。补到 `get_instruments`
之后同一份夹具即可回答，不必等实现。

**缺一份、且必须补**：`get_instruments`（`currency=BTC|ETH&kind=option&expired=false`）的响应。
每档金额要靠它给的 `settlement_period`、名义规模要靠 `contract_size`（策略要求从源读、不硬编码 1）。

补法（联通时重跑，勿改字段名）：

```
curl -sS --compressed "https://www.deribit.com/api/v2/public/get_instruments?currency=BTC&kind=option&expired=false" -o inst-BTC.json
curl -sS --compressed "https://www.deribit.com/api/v2/public/get_instruments?currency=ETH&kind=option&expired=false" -o inst-ETH.json
```

2026-11-26 两次尝试均连接失败（40s 超时 / 75s 拒绝），所以 `settlement_period='quarter'` 是否存在
**目前未确认**；补到这份响应后同一份夹具即可回答，不必等实现。

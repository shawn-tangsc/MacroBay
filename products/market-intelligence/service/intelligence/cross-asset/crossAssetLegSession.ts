/**
 * 「这条腿的市场此刻是开着还是关着」——**注入进来的一份状态**，不是在 cross-asset 里算的。
 *
 * 为什么要有这个接口（用户 2026-12-13 拍板「按行业标准」，B 案；架构师 2026-12-13 签形状）：
 *
 * 周末美元与黄金没有新成交，最后一条读数停在周五收盘。旧实现把「市场关了」当成「我们没读到」，
 * 于是整拍落进 `legs-missing`、一整天判不出、也不通知——而加密偏偏在动。行业做法是：
 * **停盘的腿用最后收盘值参与判读**，依据里标明它停在哪天；但停盘腿只能确认原档、不许翻档。
 *
 * 判定必须**有据**：场次数据挂在 macro-calendar 的交易日表上，由宏观那边提供；cross-asset 只认
 * 这个接口。**不许**用「数据旧了几个小时」去猜休市——那是把两件事（本该更新却没更新 / 本来就没有
 * 新成交）混成一个判据。
 */
export type CrossAssetMacroLeg = 'dxy' | 'gold'

/**
 * 三态（架构师 2026-12-13 签字）：
 *
 * - `open`：场次说此刻开市；
 * - `closed`：场次说此刻休市，带最后收盘与重开时刻（两个都必填：读者要看到「停在几点」）；
 * - `unknown`：**查不到**（该腿没有场次数据、时区不认、假日表打不开）。
 *
 * `unknown` 是专门的一档，不是摆设：它**不许当 `open`**（那正是这次把休市洗成缺数据的错法），
 * 也**不许当 `closed`**（反方向的同型 bug：真断供被洗成休市）。消费方拿到 `unknown` 就退回旧行为。
 */
export type CrossAssetLegSession =
  | Readonly<{ state: 'open' }>
  | Readonly<{ state: 'closed'; closedAt: string; reopensAt: string }>
  | Readonly<{ state: 'unknown' }>

export type CrossAssetLegSessionOf = (leg: CrossAssetMacroLeg, atMs: number) => CrossAssetLegSession

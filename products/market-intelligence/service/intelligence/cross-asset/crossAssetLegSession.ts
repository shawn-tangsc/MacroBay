/**
 * 「这条腿的市场此刻是开着还是关着」——**注入进来的一份状态**，不是在 cross-asset 里算的。
 *
 * 为什么要有这个接口（用户 2026-12-13 拍板「按行业标准」，B 案）：
 *
 * 周末美元与黄金没有新成交，最后一条读数停在周五收盘。旧实现把「市场关了」当成「我们没读到」，
 * 于是整拍落进 `legs-missing`、一整天判不出、也不通知——而加密偏偏在动。行业做法是：
 * **停盘的腿用最后一个收盘值参与判读**，依据里标明它停在哪天；但停盘腿只能确认原档、不许翻档
 * （「外部腿静止」不等于「外部腿同向」）。
 *
 * 判定必须**有据**：场次数据挂在 macro-calendar 的交易日表上，由宏观那边提供；cross-asset 只认
 * 这个接口。**不许**用「数据旧了几个小时」去猜休市——那是把两件事（本该更新却没更新 / 本来就没有
 * 新成交）混成一个判据。
 */
export type CrossAssetMacroLeg = 'dxy' | 'gold'

export type CrossAssetLegSession =
  | Readonly<{ state: 'open' }>
  /** 市场休市：最后收盘时刻与（已知时）重开时刻。两者都由场次数据给，不在这里算。 */
  | Readonly<{ state: 'closed'; closedAt: string; reopensAt?: string }>

/**
 * 这一条腿在 `atMs` 那一刻的场次。返回 `undefined` 表示**没有场次数据**（未接线/这条腿不适用），
 * 调用方必须按「不知道」处理：仍然是可读就按可读算，不许因此把它判成休市或缺数据。
 */
export type CrossAssetLegSessionOf = (leg: CrossAssetMacroLeg, atMs: number) => CrossAssetLegSession | undefined

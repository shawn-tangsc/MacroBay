/**
 * 卡面文案的类型（形状来自 `productText.pages.intelligence.portal.dashboard.cockpit`）。
 * 具体句子只在那张表里，组件里一个字面量都不许有。
 */
export type CockpitCardText = Readonly<{
  title: string
  assetBtc: string
  assetEth: string
  /** 卡头 OBS 行前缀（`OBS` 三个字母在英文里也是它，一并走表）。 */
  obsPrefix: string
  /** 没有数据源的那几格统一写这一句，不许编数。 */
  notConnected: string
  dialFlow: string
  flowSubNotConnected: string
  dialRisk: string
  dialRemaining: string
  range7d: string
  funding: string
  ratios: string
  ratioTopAccounts: string
  ratioAllAccounts: string
  ratioTopPositions: string
  railNotConnected: string
}>

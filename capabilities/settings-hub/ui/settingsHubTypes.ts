/** 当前设置面可上报给抽屉壳的保存/脏状态；壳据此显示保存栏并在离开前确认。 */
export type SettingsHubPaneState = Readonly<{
  dirty: boolean
  saving?: boolean
  failure?: string
  save?: () => void
}>

/** 各能力 `settings/` 组件收到的统一 props（只要求这一点，其余 props 由组件自己决定）。 */
export type SettingsHubSettingComponentProps = Readonly<{
  onState?: (state: SettingsHubPaneState) => void
  /** 源未开启时的配置跳转：由设置中心切到通用「数据源」入口并定位这个源。 */
  onOpenSourceConfig?: (sourceId: string) => void
  /** 不透明聚焦目标，只在打开请求指向该模块设置面时提供；由设置面自己解释并落焦。 */
  focusTarget?: string
}>

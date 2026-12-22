import { sentimentCopyZh } from './copy.zh'
/**
 * sentiment 能力包文案（zh-CN）——S5 先搬 fear-greed 两格设置所需的句子。
 *
 * 键名沿用 `settings.intelligenceSources.*`（与 data-sources 通用行组件读取的键一致），
 * 外加本包自己的 `settings.fearGreed.*`（模块标题、格名与读写状态句）。
 */
export const sentimentTextZh = {
  settings: {
    intelligenceSources: {
      sourceNames: {
        'alternative-fear-greed': '恐惧与贪婪指数',
        'deribit-options': 'Deribit 期权'
      },
      openSourceConfig: '打开 {name} 的配置',
      cellEnabled: { disable: '停用 {cell} 这一格', enable: '启用 {cell} 这一格' },
      collectionPolicy: {
        collectionPreset: '采集预设',
        frequency: '频率',
        builtinCadence: '内置频率',
        builtinCadenceNote: '这个源的采集节奏由产品内置，不能在这里调整。',
        builtinCadenceNoteAria: '内置频率说明',
        manualPresetNoteAria: '采集预设说明',
        notConfigurableAria: '这一行不能修改的说明',
        onDemandValue: '按需读取',
        onDemandNote: '画图时才读取，不需要设置采集节奏。',
        presets: {
          manual: '手动',
          balanced: '均衡',
          frequent: '高频'
        },
        durationMinutes: '{count} 分钟',
        durationHours: '{count} 小时',
        readoutNextAt: '间隔 {interval} · 约 {time}',
        readoutRunning: '间隔 {interval} · 正在采集',
        readoutNotStarted: '间隔 {interval} · 尚未开始',
        readoutNextUnreadable: '间隔 {interval} · 下次读不到',
        readoutManual: '手动：不自动采集',
        readoutDisabled: '未启用，不采集',
        readoutUnscheduled: '未安排',
        readoutScheduleUnreadable: '这次没读到采集排期，所以间隔和下次都没有显示。',
        presetIntervalsNote: '网页 30 分钟 / RSS 15 分钟 / 接口 10 分钟 / 状态页 2 分钟 / 宏观指标 6 小时；频繁约为均衡的 1/3，最快是状态页每分钟一次。',
        nextIsEstimateNote: '「下次」是推算的，会随任务队列前后浮动，不是承诺时刻；正在采集时不给倒计时。',
        readoutEdgesNote: '手动档只在点按钮或事件驱动时采，没有下次；排期读不到就写读不到，不写 0、也不写从未。'
      }
    },
    fearGreed: {
      moduleTitle: '恐惧与防跌溢价',
      cells: {
        index: '恐惧与贪婪',
        skew: '期权偏斜'
      },
      loading: '正在读取…',
      saveFailed: '保存失败，请重试。',
      saveFailureRetry: '重试'
    }
  },
  ...sentimentCopyZh
}

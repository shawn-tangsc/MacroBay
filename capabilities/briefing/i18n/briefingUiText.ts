/** 日报页面复用到的一小段产品看板文案（方向词、利率概率两词）；字面值与产品表逐值一致。 */
export const briefingUiText = {
  'zh-CN': {
    dailyBriefingGeneratedBanner: { title: '今日简报已生成', generatedAt: '生成时间 {time}', pendingTitle: '今日简报未生成', pendingHint: '打开日报会补生成', dismiss: '知道了' },
    zodiacDailyBriefing: '卯兔',
    conclusionDirection: { label: '方向', bullish: '偏多', bearish: '偏空', range: '震荡', undecided: '暂不判断', mixed: '信号冲突' },
    policyPath: {
      shortOutcomes: { 'no-change': '维持', 'hike-25': '加息 25', 'hike-50-plus': '加息 50+', 'cut-25': '降息 25', 'cut-50-plus': '降息 50+' },
      topRest: '其余 {value}'
    }
  },
  'en-US': {
    dailyBriefingGeneratedBanner: { title: 'Today’s brief is ready', generatedAt: 'Generated at {time}', pendingTitle: 'Today’s brief is not generated yet', pendingHint: 'Open the daily brief to generate it', dismiss: 'Got it' },
    zodiacDailyBriefing: 'Rabbit',
    conclusionDirection: { label: 'Direction', bullish: 'Bullish', bearish: 'Bearish', range: 'Range-bound', undecided: 'No call yet', mixed: 'Conflicting signals' },
    policyPath: {
      shortOutcomes: { 'no-change': 'Hold', 'hike-25': 'Hike 25', 'hike-50-plus': 'Hike 50+', 'cut-25': 'Cut 25', 'cut-50-plus': 'Cut 50+' },
      topRest: 'rest {value}'
    }
  }
} as const

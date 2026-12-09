/* 十二生肖殿的行标题与状态词：键在这里、句子在这里，两语各一份；库里只存键与参数。 */
export const workLogText = {
  'zh-CN': {
    title: {
      rat: { ruleTrigger: '子鼠 · 市场状态 · 规则触发', aiAction: '子鼠 · 市场状态 · 动作' },
      ox: { aiAction: '丑牛 · 日历播报 · 动作' },
      tiger: { ruleTrigger: '寅虎 · 恐惧贪婪 · 规则触发', aiAction: '寅虎 · 恐惧贪婪 · 动作' },
      rabbit: { aiAction: '卯兔 · 每日简报 · 动作' },
      dragon: { aiAction: '辰龙 · 宏观发布 · 动作' },
      snake: { aiAction: '巳蛇 · 审稿发帖 · 动作' },
      goat: { ruleTrigger: '未羊 · 资金面 · 规则触发', aiAction: '未羊 · 资金面 · 动作' },
      monkey: { ruleTrigger: '申猴 · 重点舆情 · 规则触发', aiAction: '申猴 · 重点舆情 · 动作' },
      rooster: { aiAction: '酉鸡 · 定时盘口 · 动作' },
      dog: { ruleTrigger: '戌狗 · 永续持仓 · 规则触发', aiAction: '戌狗 · 永续持仓 · 动作' }
    },
    field: {
      rat: { band: '档位', readsState: '读数状态' },
      ox: { slot: '播报档位', itemCount: '条数', deliveryState: '交付结果' },
      tiger: { legs: '六路读数', dataDay: '数据日' },
      rabbit: { edition: '期号', missingBlocks: '缺块' },
      dragon: { actual: '实际值', forecast: '预期值', previous: '前值' },
      snake: { channels: '发往通道', reviewResult: '过审结果' },
      goat: { stablecoinDataDay: '稳定币数据日', etfTradingDay: 'ETF 数据日', gapCount: '缺口条数' },
      monkey: { strengthTier: '强度档', storyKey: '事件键' },
      rooster: { session: '场次', lateCatchUp: '迟到补跑', focusRef: '当日关注点' },
      dog: { oiWindow: '持仓窗口', fundingWindow: '资金费率窗口', gaps: '缺口' }
    },
    hall: {
      title: '十二生肖殿',
      subtitle: '谁、什么时候、干了什么、成没成',
      retry: '重试',
      newRecords: '{count} 条新记录',
      unreadable: '有新记录没拉到',
      stalled: '疑似卡住，已 {minutes} 分钟无进展',
      disabled: '未启用',
      never: '未记录',
      duty: '祖师爷值班：今日 {today} 条，最近 {last}，失败 {failed} 条',
      records: '{count} 条记录',
      reconciled: '补记',
      close: '关闭',
      loadEarlier: '加载更早的记录',
      activityTitle: '正在干活',
      activityEmpty: '现在没有角色在干活',
      cursorReset: '记录已清理，已重新载入',
      openDetail: '打开详情',
      stepQueued: '排队中',
      stepPreparing: '准备中',
      stepAnalyzing: '分析中',
      stepPersisting: '写入中',
      stepNotifying: '通知中',
      stepRecovering: '补记中',

      activityUnreadable: '状态未知（读不到）'
    },
    status: {
      queued: '已排队',
      skipped: '已跳过',
      recorded: '只记事件',
      running: '进行中',
      succeeded: '已完成',
      failed: '失败',
      refused: '已拒绝',
      abandoned: '已中止'
    }
  },
  'en-US': {
    title: {
      rat: { ruleTrigger: 'Rat · Market state · rule fired', aiAction: 'Rat · Market state · action' },
      ox: { aiAction: 'Ox · Calendar broadcast · action' },
      tiger: { ruleTrigger: 'Tiger · Fear & greed · rule fired', aiAction: 'Tiger · Fear & greed · action' },
      rabbit: { aiAction: 'Rabbit · Daily briefing · action' },
      dragon: { aiAction: 'Dragon · Macro release · action' },
      snake: { aiAction: 'Snake · Review & post · action' },
      goat: { ruleTrigger: 'Goat · Capital flows · rule fired', aiAction: 'Goat · Capital flows · action' },
      monkey: { ruleTrigger: 'Monkey · Top stories · rule fired', aiAction: 'Monkey · Top stories · action' },
      rooster: { aiAction: 'Rooster · Session open · action' },
      dog: { ruleTrigger: 'Dog · Perpetual positioning · rule fired', aiAction: 'Dog · Perpetual positioning · action' }
    },
    field: {
      rat: { band: 'Band', readsState: 'Reading state' },
      ox: { slot: 'Broadcast tier', itemCount: 'Items', deliveryState: 'Delivery' },
      tiger: { legs: 'Six legs', dataDay: 'Data day' },
      rabbit: { edition: 'Edition', missingBlocks: 'Missing blocks' },
      dragon: { actual: 'Actual', forecast: 'Forecast', previous: 'Previous' },
      snake: { channels: 'Channels', reviewResult: 'Review result' },
      goat: { stablecoinDataDay: 'Stablecoin data day', etfTradingDay: 'ETF trading day', gapCount: 'Gaps' },
      monkey: { strengthTier: 'Strength tier', storyKey: 'Story key' },
      rooster: { session: 'Session', lateCatchUp: 'Late catch-up', focusRef: 'Focus' },
      dog: { oiWindow: 'Open-interest window', fundingWindow: 'Funding window', gaps: 'Gaps' }
    },
    hall: {
      title: 'Zodiac hall',
      subtitle: 'Who did what, when, and whether it worked',
      retry: 'Retry',
      newRecords: '{count} new records',
      unreadable: 'New records could not be fetched',
      stalled: 'Possibly stuck, no progress for {minutes} minutes',
      disabled: 'Not enabled',
      never: 'No records',
      duty: 'Channel master on duty: {today} today, last {last}, {failed} failed',
      records: '{count} records',
      reconciled: 'backfilled',
      close: 'Close',
      loadEarlier: 'Load earlier records',
      activityTitle: 'Working now',
      activityEmpty: 'No role is working right now',
      cursorReset: 'Records were cleaned up; reloaded',
      openDetail: 'Open details',
      stepQueued: 'Queued',
      stepPreparing: 'Preparing',
      stepAnalyzing: 'Analyzing',
      stepPersisting: 'Saving',
      stepNotifying: 'Notifying',
      stepRecovering: 'Backfilling',

      activityUnreadable: 'Status unknown (unreadable)'
    },
    status: {
      queued: 'Queued',
      skipped: 'Skipped',
      recorded: 'Recorded only',
      running: 'Running',
      succeeded: 'Succeeded',
      failed: 'Failed',
      refused: 'Refused',
      abandoned: 'Abandoned'
    }
  }
} as const

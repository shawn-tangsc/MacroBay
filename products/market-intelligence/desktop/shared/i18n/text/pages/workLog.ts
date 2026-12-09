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
    status: {
      queued: '已排队',
      skipped: '已跳过',
      recorded: '只记事件',
      running: '进行中',
      succeeded: '已完成',
      failed: '失败',
      refused: '已拒绝'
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
    status: {
      queued: 'Queued',
      skipped: 'Skipped',
      recorded: 'Recorded only',
      running: 'Running',
      succeeded: 'Succeeded',
      failed: 'Failed',
      refused: 'Refused'
    }
  }
} as const

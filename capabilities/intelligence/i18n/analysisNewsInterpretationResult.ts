/**
 * 按条「AI 解读」结果条的文案（归简报线；新闻抽屉「解读节」的文案归舆情，不在这里）。
 *
 * 一格一句：每个码给「读者看到的一句」与「能做什么」，动作是闭集里的一个 token，界面据此接
 * 设置页 / 重试 / 刷新 / 查看原因，不去匹配句子。表外的码不直通——落到兜底那一句。
 */
import { analysisTimelineFailureReasons } from './analysisTimelineFailureReasons'

export const analysisNewsInterpretationResultText = {
  'zh-CN': {
    /** 非失败结局的状态词（2026-12-20 产品定稿）：原因句复用 `failureReasons` 现有两句。 */
    status: { skipped: '已跳过', stale: '事件已过时效', expired: '已过期' },
    states: {
      'analysis-not-enabled': { sentence: '还没开启 AI 分析', action: '打开 AI 分析' },
      'analysis-provider-not-ready': { sentence: '模型还没配置好，解读跑不了', action: '去配置模型' },
      'analysis-initial-request-unavailable': { sentence: '分析服务正在启动，稍后再试', action: '稍后再试' },
      'analysis-initial-request-failed': { sentence: '这次没能排上分析', action: '再试一次' },
      'analysis-event-group-not-found': { sentence: '这条的内部状态对不上，刷新后再试', action: '刷新' },
      // 读者话：不许出现「引用」「证据」「insufficient」这类内部词（用户 2026-12-11 截图）。
      'insufficient-facts:trigger-evidence-missing': { sentence: '这条新闻的原文没取到，暂时没法解读它', action: '查看原因' },
      'insufficient-facts:market-facts-below-minimum': { sentence: '当前可用的市场读数不足两条，解读只能编，先不跑', action: '查看原因' },
      // 「没有判定」与「不够格」不是一个意思：前者只能等，后者本来就不该点。两件事不许共用兜底那一句。
      'no-judgment': { sentence: '这条还没有情绪判定，等判定写下来才能解读', action: null },
      // 运行被打断/卡住：它不是「跑完了」，也不是「没能开始」——那句话会说错话（没有与拿不到要分开）。
      'analysis-run-interrupted': { sentence: '这次解读没跑完（应用关了或运行时中断），可再试一次', action: '再试一次' },
      'analysis-author-not-registered': { sentence: '这次解读的作者还没有登记，解读没有开始', action: null },
      'analysis-news-score-below-threshold': { sentence: analysisTimelineFailureReasons['zh-CN']['analysis-news-score-below-threshold'], action: null },
      'analysis-event-stale': { sentence: analysisTimelineFailureReasons['zh-CN']['analysis-event-stale'], action: null },
      'not-eligible': { sentence: '这条不在可单独解读的范围内', action: null },
      // 结构性原因：这条新闻**在库里**，只是标题没落库（v5 之前的行）。重试无用，也不许写成
      // 「刷新后再试」——那是把「我们没记下来」说成「你等一下就好」。
      'news-title-not-recorded': { sentence: '这条新闻的标题没有留在库里（旧数据），没法点名解读它', action: null },
      // 找不到 ≠ 不够格：前者这条新闻已经不在了（被清理、或被新的采集替换掉），后者是它本来就不该单独解读。
      'item-not-found': { sentence: '这条新闻已经不在库里了（可能已被清理），没法解读', action: '刷新' }
    },
    /** 表外的码只落到这一句：读者能做的只有再试一次。 */
    fallback: { sentence: '这次没能开始解读', action: null }
  },
  'en-US': {
    status: { skipped: 'Skipped', stale: 'Past its time window', expired: 'Expired' },
    states: {
      'analysis-not-enabled': { sentence: 'AI analysis is off', action: 'Turn on AI analysis' },
      'analysis-provider-not-ready': { sentence: 'No model is configured, so the reading cannot run', action: 'Configure a model' },
      'analysis-initial-request-unavailable': { sentence: 'The analysis service is still starting; try again shortly', action: 'Try again shortly' },
      'analysis-initial-request-failed': { sentence: 'The analysis could not be queued this time', action: 'Try again' },
      'analysis-event-group-not-found': { sentence: 'This item is out of step internally; refresh and try again', action: 'Refresh' },
      'insufficient-facts:trigger-evidence-missing': { sentence: 'The original article for this news could not be fetched, so it cannot be read yet', action: 'See why' },
      'insufficient-facts:market-facts-below-minimum': { sentence: 'Fewer than two market readings are available, so a reading would have to invent them; not running it', action: 'See why' },
      'no-judgment': { sentence: 'This item has no sentiment judgment yet; it can be read once one is written', action: null },
      'analysis-run-interrupted': { sentence: 'The interpretation was interrupted (the app closed or the runtime stopped); try again', action: 'Try again' },
      'analysis-author-not-registered': { sentence: 'The author for this reading is not registered, so it did not start', action: null },
      'analysis-news-score-below-threshold': { sentence: analysisTimelineFailureReasons['en-US']['analysis-news-score-below-threshold'], action: null },
      'analysis-event-stale': { sentence: analysisTimelineFailureReasons['en-US']['analysis-event-stale'], action: null },
      'not-eligible': { sentence: 'This item is not something that can be read on its own', action: null },
      // Structural: the news item exists, but its headline was never stored (rows before v5). Retrying
      // cannot help, and "refresh and try again" would blame the reader for our missing column.
      'news-title-not-recorded': { sentence: 'This news item has no stored headline (older data), so it cannot be read by name', action: null },
      'item-not-found': { sentence: 'This news item is no longer in the store (it may have been cleaned up), so it cannot be read', action: 'Refresh' }
    },
    fallback: { sentence: 'The reading could not start this time', action: null }
  }
} as const

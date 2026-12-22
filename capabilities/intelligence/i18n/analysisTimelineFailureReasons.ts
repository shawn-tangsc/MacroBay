/**
 * 两条读者可见原因句（2026-12-20 产品经理定稿）：新闻解读结果与时间轴共用同一措辞。
 *
 * 纯数据、Node 安全：不引用任何能力包 `/ui`（那些入口会拖入 React/CSS），主进程与渲染层都可导入。
 */
export const analysisTimelineFailureReasons = {
  'zh-CN': {
    'analysis-event-stale': '这条新闻讲的事已经过去很久（超过时效），没有解读、也没有推送。',
    'analysis-news-score-below-threshold': '申猴给这条新闻的权重评分不够，后面没有继续解读，也没有推送。'
  },
  'en-US': {
    'analysis-event-stale': 'The event this story reports happened too long ago to interpret, so it was not published or pushed.',
    'analysis-news-score-below-threshold': 'The analyst scored this story too low to continue, so it was not published or pushed.'
  }
} as const

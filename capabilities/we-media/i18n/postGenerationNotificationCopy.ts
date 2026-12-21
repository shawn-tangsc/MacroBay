/**
 * 「生成帖子」结果通知的回退句（中英各一份）。
 *
 * 生成流水线归 we-media；产品只把这三格挂到通知事件的 key 上，句子本身由能力拥有。
 * 成功/失败时正文由业务线拼好原样承接，`{title}`/`{body}` 由通知端口替换。
 */
export const postGenerationResultCopy = {
  'zh-CN': {
    title: '帖子生成结果 · {title}',
    body: '{body}',
    reason: '生成帖子的一次结果。'
  },
  'en-US': {
    title: 'Post generation result · {title}',
    body: '{body}',
    reason: 'One generated-post result.'
  }
} as const

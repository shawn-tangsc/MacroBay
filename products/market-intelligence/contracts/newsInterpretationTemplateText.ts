/**
 * 舆情解读最终文案里**读者看得见的那几句**的唯一定义（Chief 2026-12-07 拍板）。
 *
 * 为什么放在 contracts：手机推送在服务侧、读不到桌面的 `productText`；而 `productText` 又要给
 * 卡片/详情用。两边各写一份字面量，改一处另一处不动——这周已经因为「判据/文案复制成两份」返工三次。
 * 放进 contracts 后，服务侧模板与桌面文案表都 import 这一份。
 *
 * 判据（有守卫用例）：这两个字符串全仓只允许出现一次（本文件），其它地方一律引用常量。
 */
export type NewsInterpretationTemplateLanguage = 'zh-CN' | 'en-US'

export const newsInterpretationTemplateText: Readonly<{
  /** 第一行固定文案（用户 2026-12-07 原话）；补跑时也照写，真实时刻在下一行。 */
  receivedLine: Readonly<Record<NewsInterpretationTemplateLanguage, string>>
  /**
   * 正文里没写事件发生时间时的**固定句**（用户 2026-12-07）。
   *
   * 段 1 第二行说的是「新闻里那件事什么时候发生」，不是新闻发布时间——发布时间在原文链接里就有。
   * 正文没写就如实说这一句；**绝不许拿发布时间顶上**，那是编事实。
   */
  eventTimeMissing: Readonly<Record<NewsInterpretationTemplateLanguage, string>>
  /** 五段标题：顺序由模板常量给，这里只给名字。 */
  sectionTitles: Readonly<Record<NewsInterpretationTemplateLanguage, Readonly<Record<'when' | 'what' | 'market' | 'judgement' | 'source', string>>>>
}> = Object.freeze({
  receivedLine: Object.freeze({
    'zh-CN': '刚刚收到消息',
    'en-US': 'Just received'
  }),
  eventTimeMissing: Object.freeze({
    'zh-CN': '新闻未写明事件发生时间',
    'en-US': 'The news does not state when the event happened'
  }),
  sectionTitles: Object.freeze({
    'zh-CN': Object.freeze({
      when: '什么时候', what: '发生了什么', market: '影响哪个市场', judgement: '我的判断', source: '原文链接'
    }),
    'en-US': Object.freeze({
      when: 'When', what: 'What happened', market: 'Which market it affects', judgement: 'My call', source: 'Source'
    })
  })
})

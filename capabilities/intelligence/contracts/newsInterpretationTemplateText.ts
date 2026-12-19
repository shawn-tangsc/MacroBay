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
  /** 五段标题：顺序由模板常量给，这里只给名字。 */
  sectionTitles: Readonly<Record<NewsInterpretationTemplateLanguage, Readonly<Record<'when' | 'what' | 'market' | 'judgement' | 'source', string>>>>
  /**
   * 「出处 · 发布」那一段（用户 2026-12-14）：谁先报的、几点发的。
   * 三种形态各一条模板——缺一环就只写有的那环，两个都没有就整段不出现（不留「未知时间」）。
   */
  publication: Readonly<Record<NewsInterpretationTemplateLanguage, Readonly<{
    both: string
    sourceOnly: string
    timeOnly: string
  }>>>
  /**
   * 「建议深评」那一块的标题（用户 2026-12-15）：判读结论建议深评时，理由跟正文一起推到手机。
   *
   * 只在 `deepReview.transfer === true` 时出现；不转或没有结论就整块不出现。
   * 它是**推送**的标题（只表达「建议」），与详情页「要不要转深评」（三态）不是同一处显示，
   * 所以各自一个键，不互相借用。
   */
  deepReviewTitle: Readonly<Record<NewsInterpretationTemplateLanguage, string>>
}> = Object.freeze({
  receivedLine: Object.freeze({
    'zh-CN': '刚刚收到消息',
    'en-US': 'Just received'
  }),
  sectionTitles: Object.freeze({
    'zh-CN': Object.freeze({
      // 2026-12-13 用户：申猴不判多空，「我的判断」这个标题留着就是个空判断。
      // 这一段只放作废条件，标题照内容说。
      when: '什么时候', what: '发生了什么', market: '影响哪个市场', judgement: '什么情况下这个看法会变', source: '原文链接'
    }),
    'en-US': Object.freeze({
      when: 'When', what: 'What happened', market: 'Which market it affects', judgement: 'What would change this view', source: 'Source'
    })
  }),
  publication: Object.freeze({
    'zh-CN': Object.freeze({
      both: '出处：{source} · 发布 {time}',
      sourceOnly: '出处：{source}',
      timeOnly: '出处：发布 {time}'
    }),
    'en-US': Object.freeze({
      both: 'Origin: {source} · Published {time}',
      sourceOnly: 'Origin: {source}',
      timeOnly: 'Origin: Published {time}'
    })
  }),
  deepReviewTitle: Object.freeze({
    'zh-CN': '建议深评',
    'en-US': 'Deep review recommended'
  })
})

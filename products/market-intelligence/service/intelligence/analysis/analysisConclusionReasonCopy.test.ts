import { describe, expect, it } from 'vitest'

import { notificationEventReasonKey } from '@platform/notifications/contracts/platformNotificationEvents'
import { formatPushText } from '@platform/notifications/delivery/channelPushPort'
import { missingRenderedField } from '@platform/notifications/runtime/notificationSubmitValidation'

import { MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS } from '../../../contracts/notificationEventKeys'
import { marketIntelligenceNotificationCopy } from '../../../desktop/shared/i18n/text/notifications'
import { analysisConclusionPushPolicy, buildAnalysisConclusionRequest } from './analysisConclusionPush'
import { newsMaterialIdLineOf } from './newsConclusionCopy'

/**
 * 推送理由句：**平台要求成品句子三段齐**，空串会被 `copy-missing` 拒收（2026-12-13 真机：
 * 我把 reason 置空，从那一刻起每条判读推送都被平台拒收，手机一条都收不到）。
 *
 * 所以这句必须是非空的、且只说「这条提醒从哪来」——不再说「你订阅了…」。
 * 服务层与桌面文案表天然有两份（主进程拿不到渲染层 i18n），照 `analysisTriggerOriginCopy`
 * 的先例：**逐字相等 + 不一致即红**，把它维持成一份口径。
 */
const reasonKey = notificationEventReasonKey(MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS.analysisConclusion)
const desktopCopy = marketIntelligenceNotificationCopy as Readonly<Record<'zh-CN' | 'en-US', Readonly<Record<string, string>>>>

const renderedOf = () => buildAnalysisConclusionRequest({
  summary: '一句话结论。',
  direction: 'bearish',
  originCategory: 'keySentiment',
  originModuleId: 'news-sentiment',
  triggerKey: 'signal.news-sentiment.strong-story',
  cutoff: '2026-12-13T10:00:00.000Z',
  occurredAt: '2026-12-13T10:00:00.000Z',
  centerOnly: false,
  bodyByLanguage: {
    'zh-CN': '刚刚收到消息：某条新闻\n\n发生了什么\n一句话。',
    'en-US': 'Just received: a story\n\nWhat happened\nOne line.'
  }
}).rendered

describe('推送理由句', () => {
  it('passes the platform copy gate as a complete three-part rendered copy', () => {
    expect(missingRenderedField(renderedOf()!, undefined)).toBeUndefined()
  })

  it('goes red the moment the reason is emptied again', () => {
    const rendered = renderedOf()!
    const broken = {
      ...rendered,
      'zh-CN': { ...rendered['zh-CN']!, reason: '' }
    }
    // 这就是 2026-12-13 真机被拒的那一下：空串 → copy-missing，平台不落库。
    expect(missingRenderedField(broken, undefined)).toBe('zh-CN.reason')
  })

  it('keeps the service sentence and the desktop copy table word for word', () => {
    expect(analysisConclusionPushPolicy.renderedCopy['zh-CN'].reason).toBe(desktopCopy['zh-CN'][reasonKey])
    expect(analysisConclusionPushPolicy.renderedCopy['en-US'].reason).toBe(desktopCopy['en-US'][reasonKey])
  })

  it('never tells the reader what he subscribed to', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      expect(analysisConclusionPushPolicy.renderedCopy[language].reason).not.toContain('订阅')
      expect(analysisConclusionPushPolicy.renderedCopy[language].reason).not.toContain('subscribe')
    }
  })
})

/**
 * 推送最末一行带素材 id（用户 2026-12-13）：巳蛇回头按这一行直接要结论。
 * 手机正文由平台 `formatPushText` 拼（标题 / 正文 / 理由 / 链接），所以素材 id 挂在理由句后面，
 * 落在整条推送的最后一行。
 */
describe('推送最末一行：素材 id', () => {
  const itemId = 'item-binance-square-news:398453733048094'
  const withId = (suffix: boolean) => buildAnalysisConclusionRequest({
    summary: '一句话结论。',
    direction: 'bearish',
    originCategory: 'keySentiment',
    originModuleId: 'news-sentiment',
    triggerKey: 'signal.news-sentiment.strong-story',
    cutoff: '2026-12-13T10:00:00.000Z',
    occurredAt: '2026-12-13T10:00:00.000Z',
    centerOnly: false,
    // 真实形状：正文最后一段就是「原文链接 + 裸 URL」，所以平台不会再追加一次链接。
    bodyByLanguage: {
      'zh-CN': '五段正文\n\n原文链接\n\nhttps://www.binance.com/en/square/post/398453733048094',
      'en-US': 'five sections\n\nSource\n\nhttps://www.binance.com/en/square/post/398453733048094'
    },
    ...(suffix ? { reasonSuffixByLanguage: { 'zh-CN': newsMaterialIdLineOf(itemId, 'zh-CN')!, 'en-US': newsMaterialIdLineOf(itemId, 'en-US')! } } : {})
  }).rendered!

  const pushTextOf = (rendered: ReturnType<typeof withId>) => formatPushText({
    title: rendered['zh-CN']!.title,
    body: rendered['zh-CN']!.body,
    reason: rendered['zh-CN']!.reason,
    actionLabels: {}
  }, 'https://www.binance.com/en/square/post/398453733048094')

  it('ends the push with the full material id, never a truncated one', () => {
    const text = pushTextOf(withId(true))
    expect(text.split('\n').at(-1)).toBe(`素材 id：${itemId}`)
    expect(text).toContain(itemId)
  })

  it('goes red when the suffix is dropped', () => {
    const text = pushTextOf(withId(false))
    expect(text.split('\n').at(-1)).not.toBe(`素材 id：${itemId}`)
    expect(text).not.toContain('素材 id')
  })

  it('keeps the line off the body, so the card never prints it', () => {
    expect(withId(true)['zh-CN']!.body).not.toContain('素材 id')
    expect(withId(true)['en-US']!.body).not.toContain('Item id')
  })

  it('renders the line from the shared copy table, both languages', () => {
    expect(newsMaterialIdLineOf(itemId, 'zh-CN')).toBe(`素材 id：${itemId}`)
    expect(newsMaterialIdLineOf(itemId, 'en-US')).toBe(`Item id: ${itemId}`)
    expect(newsMaterialIdLineOf('   ', 'zh-CN')).toBeUndefined()
  })
})

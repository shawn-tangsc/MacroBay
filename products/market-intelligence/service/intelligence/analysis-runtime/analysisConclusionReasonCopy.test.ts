import { describe, expect, it } from 'vitest'

import { notificationEventReasonKey } from '@platform/notifications/contracts/platformNotificationEvents'
import { formatPushText } from '@platform/notifications/delivery/channelPushPort'
import { missingRenderedField } from '@platform/notifications/runtime/notificationSubmitValidation'

import { MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS } from '@products/market-intelligence/catalogs/notificationEventKeys'
import { marketIntelligenceNotificationCopy } from '../../../desktop/shared/i18n/text/notifications'
import { analysisConclusionPushPolicy, buildAnalysisConclusionRequest } from '../../../notifications/analysisConclusionPush'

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
 * 素材 id 在**正文第一行**（用户 2026-12-14）：复制/转发时第一眼就在，末尾不再出现。
 * 手机正文由平台 `formatPushText` 拼（标题 / 正文 / 理由 / 链接），所以「正文第一行」就是
 * 整条推送里标题之后的第一个非空行。
 */
describe('素材 id 在正文第一行', () => {
  const itemId = 'item-binance-square-news:398483682207362'
  const rendered = (withId: boolean) => buildAnalysisConclusionRequest({
    summary: '一句话结论。',
    direction: 'bearish',
    originCategory: 'keySentiment',
    originModuleId: 'news-sentiment',
    triggerKey: 'signal.news-sentiment.strong-story',
    cutoff: '2026-12-14T00:00:00.000Z',
    occurredAt: '2026-12-14T00:00:00.000Z',
    centerOnly: false,
    // 真实形状：正文首行是素材 id（由 `newsPushBodyOf` 拼），末段是「原文链接 + 裸 URL」。
    bodyByLanguage: {
      'zh-CN': `${withId ? `${itemId}\n\n` : ''}五段正文\n\n原文链接\n\nhttps://www.binance.com/en/square/post/398483682207362`,
      'en-US': `${withId ? `${itemId}\n\n` : ''}five sections`
    }
  }).rendered!

  const pushTextOf = (body: ReturnType<typeof rendered>) => formatPushText({
    title: body['zh-CN']!.title,
    body: body['zh-CN']!.body,
    reason: body['zh-CN']!.reason,
    actionLabels: {}
  }, 'https://www.binance.com/en/square/post/398483682207362')

  it('puts the bare material id on the first line of the body, exactly once', () => {
    const text = pushTextOf(rendered(true))
    // 标题在前（平台第一条），其后第一个非空行就是**裸 id**：没有前缀、没有冒号。
    const lines = text.split('\n').filter(line => line.trim() !== '')
    expect(lines[1]).toBe(itemId)
    expect(text).not.toContain('素材 id')
    expect(text).not.toContain('Item id')
    expect(text.split(itemId)).toHaveLength(2)
  })

  it('goes red when the first line is dropped', () => {
    const text = pushTextOf(rendered(false))
    expect(text).not.toContain(itemId)
    expect(text.split('\n').filter(line => line.trim() !== '')[1]).not.toBe(itemId)
  })

  it('keeps the id out of the reason block so it never shows twice', () => {
    const body = rendered(true)['zh-CN']!
    expect(body.reason).not.toContain('素材 id')
    expect(body.reason).not.toContain(itemId)
  })
})

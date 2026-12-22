import { deribitOptionsUrl, type OptionsExpiryVenueCurrency } from './optionsExpiryVenueLink'

/**
 * 期权到期详情**块底那一行**：一句标签 + 该币种的 Deribit 期权页链接（用户 2026-11-26
 * 「详情里要有能直接打开过去的链接」）。
 *
 * 月档事件详情与日/周档位详情**同一个组件、同一个位置**（块底）：同一天两个地方两种排法，
 * 读者只会以为其中一个是错的。哪几条腿出链接由调用方的文案层算好（只出那天有数的那几条）。
 *
 * 外链怎么走：`target="_blank"` 让点击成为一次「开新窗口」的请求，主窗的
 * `setWindowOpenHandler` 一律 deny 并把 http(s) 交给宿主 `openExternal` —— 所以这里
 * **不许**自己 `window.open`、也不许在本窗口里跳转（那会把整个应用导航走，`will-navigate` 没人拦）。
 * `rel="noreferrer"` 与设置页的官网按钮同一口径：不带来源信息出去。
 */
export function OptionsExpiryVenueLinks({ label, ariaTemplate, currencies }: Readonly<{
  label: string
  /**
   * 外链的**读屏名模板**（`{currency}` 由这里替换）：可见文字只有「查看期权页 + 币种」，
   * 读屏要听得出**去哪**——「链接 BTC」不说明目的地。模板由文案层解析好再交进来，
   * 这个组件不拼字、也不知道「Deribit」这样的名字。
   */
  ariaTemplate: string
  currencies: readonly OptionsExpiryVenueCurrency[]
}>): React.ReactElement | null {
  const links = [...new Set(currencies)]
    .map((currency) => ({ currency, href: deribitOptionsUrl(currency) }))
    .filter((link): link is Readonly<{ currency: OptionsExpiryVenueCurrency; href: string }> => link.href !== undefined)
  if (links.length === 0) return null
  return <p className="mk-dayexpiry__venues" data-expiry-venues>
    <span className="mk-dayexpiry__venues-label" data-expiry-venues-label>{label}</span>
    {links.map((link) => <a className="mk-dayexpiry__venue" key={link.currency} href={link.href}
      target="_blank" rel="noreferrer" data-expiry-venue-link={link.currency}
      aria-label={ariaTemplate.replace('{currency}', link.currency)}>{link.currency}</a>)}
  </p>
}
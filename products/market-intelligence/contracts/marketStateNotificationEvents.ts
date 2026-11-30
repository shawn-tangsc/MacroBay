import type { NotificationEventDeclaration } from '../../../platform/notifications/contracts/notificationEventCatalog'
import { notificationEvent } from './notificationEventDeclaration'

/**
 * 市场状态的两个通知事件（判据：腿状态 `45d7bc9a4`、相对强弱换人 `38c2d909d`）。
 *
 * 为什么单独成文件：`product.manifest.ts` 已经贴着 500 行门禁，新事件不该再往那里堆
 * （同 `notificationEventDeclaration` 抽出来的理由）。装配端仍从 manifest 读 `notificationEvents`，
 * 这里只是把这两条声明放在一处。
 */
export const marketStateNotificationEvents: readonly NotificationEventDeclaration[] = Object.freeze([
  /**
   * 一条腿读不到、后来恢复。两种方向一条事件、三条正文：`legGap` 那一刻没交易、
   * `legFailed` 这次读取失败、`legRecovered` 读数回来了——原因不同，读者要做的事也不同，
   * 所以写成分开的变体，不靠参数拼半句。
   *
   * 申请档位是空数组：批准只批了 `center`（默认面，不写进申请），手机/桌面/提示一概不要——
   * 「我们没读到这条腿」不该叫醒人（产品经理 2026-11-30 签）。
   */
  notificationEvent('market-intelligence.market-state.leg-status', {
    category: 'reminder',
    bodyVariants: ['legGap', 'legFailed', 'legRecovered'],
    requiresUserAction: false,
    requestedDisruptionLevels: [],
    // 键 = 腿 + 扫描那一次的拍桶（`a7b842c43`：5 分钟网格，不是 15 分钟）：同一拍同一条腿只一条。
    dedupeKeyTemplate: 'market-state-leg:{leg}:{bucket}',
    dedupeUnit: 'occurrence',
    dailyLimit: 8,
    requestedBypassQuietHours: false
  }),
  /**
   * 相对强弱换人。只判两种交叉，正文分两变体。
   *
   * 申请 `channel`：批准 `center` + `channel`（产品经理 2026-11-30 签），与 `signal.triggered` 同类；
   * 不进桌面——桌面只留给失败／需修正／系统状态。
   */
  notificationEvent('market-intelligence.market-state.relative-strength', {
    category: 'reminder',
    bodyVariants: ['leaderChange', 'btcEth'],
    requiresUserAction: false,
    requestedDisruptionLevels: ['channel'],
    // 键 = 对 + 拍桶，与判据自己的 dedupeKey 逐字一致（`对@拍桶`）。
    dedupeKeyTemplate: 'relative-strength:{a}-{b}@{bucket}',
    dedupeUnit: 'occurrence',
    dailyLimit: 12,
    requestedBypassQuietHours: false
  })
])

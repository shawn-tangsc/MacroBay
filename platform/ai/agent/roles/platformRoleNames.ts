/**
 * 平台通用角色的**完整显示名**唯一来源（2026-12-14 真机）。
 *
 * 为什么单独成文件：兜底那句写死过「@小道童」，而应用里那只叫「小道童一卦」——
 * @ 的名字对不上任何人，谁都没被唤醒（这条兜底从上线起一次都没生效）。
 * 名字只许从这里取；运行时/兜底里不许再出现手写人名。
 *
 * 放在这个小组件里的理由：结算/看门狗模块要用它，而角色花名册会把生成物、fetch、
 * 生命周期整条链拖进来。**显示名字面量不许动**：设置页按 roleId + 名字认人，
 * 改了那两只就从界面上消失（用户 2026-12-10 才说过「以为这两只不存在」）。
 */
export const CHIEF_NAME = '小道童一卦'
/** 英文界面下角色名的同一个词（platformText.nav.chief 英文值引用它）。 */
export const CHIEF_NAME_EN = 'Xiao Daotong'
/** 首页显示名（用户 2026-12-17 双显示名决定：首页叫「小道童」，设置页/Bot 仍叫「小道童一卦」）。 */
export const CHIEF_HOME_NAME = '小道童'
export const CHIEF_HOME_NAME_EN = 'Chief'
/** 独立 Agent 窗口的标题（用户 2026-12-17 定）：中文带「观潮」前缀，与角色名区分。 */
export const CHIEF_WINDOW_TITLE = '观潮·小道童一卦'
export const CHIEF_WINDOW_TITLE_EN = 'MacroBay · Xiao Daotong'
export const CHANNEL_BOT_NAME = '祖师爷'
/** 首页显示名（英文 Founder）。 */
export const CHANNEL_BOT_HOME_NAME = '祖师爷'
export const CHANNEL_BOT_HOME_NAME_EN = 'Founder'

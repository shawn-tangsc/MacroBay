/**
 * Owner: apps/desktop-shell renderer / shell/bypass。
 *
 * 「打开/关闭承载 AI（直连）视图的抽屉」这一条事件名：产品侧发、壳层收。
 *
 * 为什么用事件不走 props：产品（`products/**`）不许 import 壳层；而这个抽屉的 DSH 视图宿主
 * 必须留在壳层（它和页签共用同一份所有权裁决）。同一条事件带 `open: false` 就是关——
 * 与 `app-shell:navigate` 同一套路，不新增第二条通道。
 */
export const BYPASS_DRAWER_EVENT = 'app-shell:bypass-drawer'

/**
 * 渲染层往页面控制台写诊断日志时用的前缀。
 *
 * 主进程只转发**带这个前缀**的行（`bypassEmbedHost` 的 `console-message` 过滤），所以两边必须同一个值；
 * 但它不能 import 主进程那份常量（渲染层不引 platform/desktop/main）。一致性由用例钉住：
 * `bypassEmbedLogPrefix.test.ts` 读两边源码比对。
 */
export const BYPASS_EMBED_LOG_PREFIX = '[bypass-embed]'

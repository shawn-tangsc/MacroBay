/**
 * 「关掉详情后焦点回到哪儿」的答案：**点开这一层的那一刻**屏幕上拿着焦点的那颗元素。
 *
 * 为什么必须在这一刻取，而不是等抽屉挂上以后：inline 档一挂上，容器里除「遮罩 + 面板」外的兄弟
 * 全部 `inert`（`MiSideDrawer` 从壳里做，多一个调用点就多漏一次），而浏览器对变成 `inert` 的
 * 子树会收走焦点——那一刻 `document.activeElement` 已经不是触发处，而是 `body`。所以取值的时点
 * 只有一处：布局点开详情的那一下（`setOpenEntry`），两个入口（时间线那一行、结论卡那颗按钮）
 * 都从那里过。
 *
 * `body` 不算触发处：焦点本来就不在任何元素上（键盘从别处来、或者程序化打开的），这时候
 * 宁可不抢——把焦点硬塞回 body 没有意义。
 *
 * 抽成独立文件是因为布局已经贴着 500 行：判据留在这里，布局只留一次调用。
 */
export function detailTriggerNow(active: Element | null = document.activeElement): HTMLElement | null {
  return active instanceof HTMLElement && active !== document.body ? active : null
}

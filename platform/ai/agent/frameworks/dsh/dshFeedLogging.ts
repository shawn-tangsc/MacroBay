/**
 * 迟到回复流的帧日志判据（2026-12-18 日志降噪）。
 *
 * 服务端每 6 秒轮换一次这条流，每次重连都会推一批帧；逐帧记一行，真机一天就是 2314 行
 * （`app.log` 8005 行里 44% 是这条事件），而它们携带的信息只有「这一帧几条、断点在哪」。
 * 计数不变时不记；`connected` / `rotated` / `failed` 仍照原样每次记——那三个是状态迁移，
 * 吞掉它们等于吞掉诊断。
 *
 * 单独放在这里而不是留在 `dshDsBotChat.ts` 里：那个文件已到 488 行，体积门禁上限 500，
 * 把这个判据塞回去会把整条迁移线逼到红线边上。
 */
export function shouldLogFeedFrame(lastLoggedCount: number | null, count: number): boolean {
  if (count <= 0) return false
  return lastLoggedCount !== count
}

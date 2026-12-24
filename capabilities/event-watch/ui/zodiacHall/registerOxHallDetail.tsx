import { registerHallDetailContent, resolveHallDetailDefault } from '@platform/agent-hall/desktop/detailRegistry'
import { OxHallDetailContent } from './OxHallDetailContent'
import { oxHallDetailOf } from './oxHallDetailModel'

/**
 * 丑牛（zodiac-ox）的任务详情注册：播报 / 网上取证 / 发布解读。
 *
 * 只交内容区；骨架（头像、标题、状态药丸、关闭、遮罩、焦点）由殿的 `TaskDetailDrawer` 提供。
 * 本类记录的数据缺席时退回殿的通用默认块，不留空槽。
 */
export function registerOxHallDetail(): void {
  registerHallDetailContent('zodiac-ox', (detail, resolveText) => {
    const view = oxHallDetailOf(detail)
    if (view === undefined) return resolveHallDetailDefault('zodiac-ox')?.(detail, resolveText) ?? null
    return <OxHallDetailContent view={view} resolveText={resolveText} />
  })
}

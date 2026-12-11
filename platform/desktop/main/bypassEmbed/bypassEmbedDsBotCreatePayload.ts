/**
 * 重建一只角色时，`create-bot` 的 payload 怎么拼。
 *
 * **为什么单独一个文件**：重置（`resetRoleSessionsNow`）与花名册建角色用的是同一份 payload 形状，
 * 而这里有一条用户 2026-12-12 定的硬口径——**重置清的是会话，不是配置**：
 * 读者给某个角色改过的模型、人设、头像必须跟到新那一只上，否则「重置一下」等于把他做过的设置抹了。
 *
 * 之前的事实：`create-bot` 的 `model` 一律取预置常量，于是重置一次，读者改过的模型就回到默认值。
 */

export type CreatePayloadPlan = Readonly<{
  name: string
  role: string
  color: string
  /** 头像图形档（`avatar.shape`）。 */
  shape: string
  /** 预置里的模型；读者没改过时用它。 */
  model: string
  /** 预置里的人设。 */
  instructions: string
  /** 预置里的图片头像（`data:image/…`）。 */
  avatarImage?: string
}>

/** 这一只角色**现在**的配置（从 DSH 存档读到的那份）。 */
export type CreatePayloadPrevious = Readonly<{
  model?: string
  instructions?: string
  avatarImage?: string
}>

export type CreateBotPayload = Readonly<{
  payload: Readonly<{
    name: string
    role: string
    color: string
    avatar: Readonly<{ shape: string }>
    model: string
    instructions: string
  }>
  /** 建完之后要不要再写一张图片头像；没有就是 `undefined`（不写）。 */
  avatarImage?: string
}>

/** 空串与纯空白一律当「没设置」，回落到预置值——不许把 `''` 当成读者的选择。 */
function keep(value: string | undefined, fallback: string): string {
  return value !== undefined && value.trim() !== '' ? value : fallback
}

export function createBotPayloadOf(
  plan: CreatePayloadPlan,
  previous?: CreatePayloadPrevious
): CreateBotPayload {
  const avatarImage = previous?.avatarImage !== undefined && previous.avatarImage !== ''
    ? previous.avatarImage
    : plan.avatarImage
  return {
    payload: {
      name: plan.name,
      role: plan.role,
      color: plan.color,
      avatar: { shape: plan.shape },
      // 读者改过的跟着走；没改过就用预置。
      model: keep(previous?.model, plan.model),
      instructions: keep(previous?.instructions, plan.instructions)
    },
    ...(avatarImage === undefined || avatarImage === '' ? {} : { avatarImage })
  }
}

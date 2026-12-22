import type { SettingsHubEntryId } from './settingsHubDiscovery'

/** 打开设置中心的一次请求；由已注册的宿主接手，壳本身不造抽屉、不猜路由。 */
export type SettingsHubOpenRequest = Readonly<{
  entry: SettingsHubEntryId
  settingId?: string
  focusTarget?: string
}>

export type SettingsHubHostHandler = (request: SettingsHubOpenRequest) => boolean

type HostSlot = Readonly<{ handler: SettingsHubHostHandler }>

/** 只保存当前宿主；后注册的替换前者，注销只清除自己登记的那个槽位。 */
let currentHost: HostSlot | undefined

export function registerSettingsHubHost(handler: SettingsHubHostHandler): () => void {
  const slot: HostSlot = { handler }
  currentHost = slot
  return () => {
    if (currentHost === slot) currentHost = undefined
  }
}

/** 有已注册宿主接手返回 true；没有宿主（或宿主失败）返回 false，不产生任何副作用、不抛错。 */
export function openSettingsHub(request: SettingsHubOpenRequest): boolean {
  const host = currentHost
  if (host === undefined) return false
  try {
    return host.handler(request) === true
  } catch {
    return false
  }
}

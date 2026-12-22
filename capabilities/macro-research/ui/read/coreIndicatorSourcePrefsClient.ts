import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import type { CoreIndicatorSourcePrefsClient } from '../../contracts/coreIndicatorSourcePrefs'
import { CORE_INDICATOR_SOURCE_PREFS_IPC_METHODS } from '../../contracts/coreIndicatorSourcePrefsIpc'

/**
 * 渲染层看到的第二层配置：两个动作。`read()` 只回显式**关掉**的键（缺键由调用方当作开）。
 * 走平台 `invokeRegisteredMethod`（method → product 路由由生成表给出，包内不写产品 id）。
 */
export const coreIndicatorSourcePrefsClient: CoreIndicatorSourcePrefsClient = {
  async read() {
    return await invokeRegisteredMethod(CORE_INDICATOR_SOURCE_PREFS_IPC_METHODS.read) as Record<string, boolean>
  },
  async write(preferenceKey, enabled) {
    await invokeRegisteredMethod(CORE_INDICATOR_SOURCE_PREFS_IPC_METHODS.set, { preferenceKey, enabled })
  }
}

/**
 * 无头读页面的 Electron 装配：内存分区会话 + 分区代理 + 平台隐藏窗口工厂。
 *
 * 两件事在这里落实，不在 `headlessPageReader` 里：
 * 1. **独立内存分区**（不带 `persist:`）：进程内复用 cookie，退出即清，不落盘、不带读者登录态、
 *    不污染默认分区。`applySessionProxySettings` 只对 `session.defaultSession` 生效，所以这个
 *    分区必须**自己** `setProxy` + `forceReloadProxyConfig`——照抄默认会话会直连失败，而失败会
 *    表现成第三种没人认识的错。
 * 2. **未配置代理先判**：有效代理为直连时直接回 `proxy-required`，不白开一个 25 秒的窗口。
 *
 * 窗口构造统一走 `createHiddenWindow`：全仓 `new BrowserWindow` 不再长第四处裸 `new`。
 */

import { session } from 'electron'

import { buildSessionProxyConfig, type SessionProxyConfig } from '../../../network/proxyConfig'
import type { NetworkSettings } from '../../../settings/schema/appSettings'
import { createHiddenWindow } from './hiddenWindow'
import {
  HEADLESS_PAGE_DEFAULT_PARTITION,
  readHeadlessPage,
  type HeadlessPageReadInput,
  type HeadlessPageReadOutcome,
  type HeadlessPageWindow,
  type SessionProxyReadiness
} from './headlessPageReader'

/** 组合根注入给产品侧的读口：产品不认识窗口，只知道「给 URL、等什么、取什么」。 */
export type HeadlessPageReader = (input: HeadlessPageReadInput) => Promise<HeadlessPageReadOutcome>

/** 分区会话的最小端口：够应用代理即可，测试可以给替身。 */
export type HeadlessPartitionSession = Readonly<{
  setProxy: (config: SessionProxyConfig) => Promise<void>
  forceReloadProxyConfig: () => Promise<void>
}>

export type HeadlessPageReaderDeps = Readonly<{
  readNetwork: () => Promise<NetworkSettings>
  /** 测试接缝：默认真 Electron 分区。 */
  fromPartition?: (partition: string) => HeadlessPartitionSession
  /** 测试接缝：默认真隐藏窗口（`createHiddenWindow`）。 */
  createWindow?: (partition: string) => HeadlessPageWindow
}>

export function createHeadlessPageReader(deps: HeadlessPageReaderDeps): HeadlessPageReader {
  const fromPartition = deps.fromPartition
    ?? ((partition: string): HeadlessPartitionSession => session.fromPartition(partition))
  const createWindow = deps.createWindow ?? createHiddenPageWindow

  return (input) => readHeadlessPage(input, {
    prepareSession: (partition) => preparePartitionSession(deps.readNetwork, fromPartition, partition),
    createWindow
  })
}

/**
 * 把应用网络设置应用到**本分区**。判据：`proxyMode === 'custom'` 时该分区 `getProxy({})` 的
 * 规则串必须与默认会话相等（默认会话由启动链的 `applySessionProxySettings` 应用同一份设置）。
 */
export async function preparePartitionSession(
  readNetwork: () => Promise<NetworkSettings>,
  fromPartition: (partition: string) => HeadlessPartitionSession,
  partition: string
): Promise<SessionProxyReadiness> {
  let network: NetworkSettings
  try {
    network = await readNetwork()
  } catch (error) {
    return { ok: false, reason: 'proxy-unavailable', detail: describe(error) }
  }

  const proxyConfig = buildSessionProxyConfig(network)
  // 直连就是「没配代理」：这个页面直连必然失败，读者要做的是去配，不是等一次 25 秒的渲染超时。
  if (proxyConfig.mode === 'direct') return { ok: false, reason: 'proxy-required' }

  try {
    const partitionSession = fromPartition(partition)
    await partitionSession.setProxy(proxyConfig)
    await partitionSession.forceReloadProxyConfig()
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: 'proxy-unavailable', detail: describe(error) }
  }
}

/** 平台隐藏窗口 → 读页面端口。事件只暴露「主帧加载失败」和「渲染进程崩了」两件。 */
export function createHiddenPageWindow(partition: string = HEADLESS_PAGE_DEFAULT_PARTITION): HeadlessPageWindow {
  const window = createHiddenWindow({ partition, width: 1280, height: 900 })
  const webContents = window.webContents

  return {
    loadURL: (url) => window.loadURL(url),
    executeJavaScript: <T>(code: string) => webContents.executeJavaScript(code) as Promise<T>,
    onDidFailLoad: (listener) => {
      const handler = (
        _event: unknown,
        errorCode: number,
        errorDescription: string,
        _validatedURL: string,
        isMainFrame: boolean
      ): void => { listener({ errorCode, errorDescription, isMainFrame }) }
      webContents.on('did-fail-load', handler)
      return () => { webContents.removeListener('did-fail-load', handler) }
    },
    onRenderProcessGone: (listener) => {
      const handler = (): void => { listener() }
      webContents.on('render-process-gone', handler)
      return () => { webContents.removeListener('render-process-gone', handler) }
    },
    destroy: () => {
      if (!window.isDestroyed()) window.destroy()
    }
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

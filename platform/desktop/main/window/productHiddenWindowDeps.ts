/**
 * 产品能拿到的「隐藏窗口」两类能力，一处装好：出图与读页面。
 *
 * 组合根只给入口 URL、preload 与网络设置读取口；产品不认识窗口，也不 import 平台窗口文件。
 * 拆成这个模块是为了让 `app.ts` 的装配线不因新增一类能力继续变长（文件体积门禁只减不增）。
 */

import type { NetworkSettings } from '../../../settings/schema/appSettings'
import { createBriefingPosterCapture, type BriefingPosterCapture } from './briefingPosterCapture'
import { createHeadlessPageReader, type HeadlessPageReader } from './headlessPageHost'

export type ProductHiddenWindowDeps = Readonly<{
  /** 一次性隐藏窗口出图；未注入＝不出图。 */
  captureBriefingPoster?: BriefingPosterCapture
  /** 无头读页面；未注入＝这条采集没有取数能力，按 `window-failed` 报，不静默。 */
  readPlatformPage?: HeadlessPageReader
}>

export function createProductHiddenWindowDeps(input: Readonly<{
  entryUrl: string
  preload: string
  readNetwork: () => Promise<NetworkSettings>
}>): ProductHiddenWindowDeps {
  return {
    captureBriefingPoster: createBriefingPosterCapture({ entryUrl: input.entryUrl, preload: input.preload }),
    readPlatformPage: createHeadlessPageReader({ readNetwork: input.readNetwork })
  }
}

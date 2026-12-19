import {
  SignalDetail as PlatformSignalDetail,
  useSignalDetail,
  type SignalDetailGroup,
  type SignalDetailRow
} from '@platform/ui/components/signal-detail'

import { useProductOrSentimentTextKey } from '../../../shared/i18n/useProductOrSentimentTextKey'

export { useSignalDetail }
export type { SignalDetailGroup, SignalDetailRow }

/**
 * 牌子背后的读数块 —— **产品侧适配层**。
 *
 * 画法与展开态 hook 已搬进 `platform/ui/components/signal-detail`（三个能力包/产品共用一件，
 * 放在产品里会逼另外两处反向 import）。这里只剩一件产品的事：**默认用它自己的词表解析键**。
 *
 * 键空间有两套：产品词表（`pages.intelligence...`）与能力包码表（`positioning.*` 这类）。
 * 调用方传了 `resolveText` 就用它（包内传包内码表），不传就落回产品词表——两条历史调用路径
 * 因此都不用改一次传参。平台件本身要求必填，不给自己兜一个「解析不出来显示键名」的默认。
 */
export function SignalDetail({ resolveText, ...props }: Readonly<{
  id: string
  titleKey: string
  groups?: readonly SignalDetailGroup[]
  rows?: readonly SignalDetailRow[]
  noteKey?: string
  /** 可选覆盖：键属于哪个键空间由调用方决定；不给就按产品词表解析。 */
  resolveText?: (key: string) => string
}>): React.ReactElement {
  const productResolve = useProductOrSentimentTextKey()
  return <PlatformSignalDetail {...props} resolveText={resolveText ?? productResolve} />
}

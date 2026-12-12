import { Button } from 'antd'
import { Copy } from 'lucide-react'
import type { ReactElement } from 'react'

import { IconButton } from '@platform/ui/components/icon-button'
import { Popover } from '@platform/ui/components/popover'
import { useToast } from '@platform/ui/components/toast'

import { agentRoles } from '../../../../../contracts/agentRoles'
import { actorAvatarOf } from '../avatars'
import { POST_RUN_TEXT, sendActionKey } from './postRunDetailText'

import './postRunDetail.css'

/**
 * 正文区的**头一行**（用户 2026-12-12 要的三样里的一行）：发布者头像＋名字，右侧两颗动作
 * ——复制（`IconButton sm 22`）与「已发送」（可点开投递明细的小钮）。
 *
 * 三条定死的：
 * 1. **按实际发布者取头像**（`agent-<zodiac>` 那套）；取不到才退到巳蛇那张，不画占位图。
 * 2. **「已发送」不是状态药丸**：它是「点开看明细」的入口，状态词只在下面的状态条出现一次；
 *    不可用态（还没走到投递 / 无可用频道）禁用并把原因挂在 `title` 上。
 * 3. **复制的是发出去的那一整篇**：标题＋空行＋正文，不是屏上看到的摘要。
 *
 * 这一行不碰数据：`send` / `phone` / `deliver` 由抽屉从帖子库的投递尝试算好再传进来。
 */
type Resolve = (key: string, params?: Record<string, string | number>) => string

export type PostRunSendState = 'sent' | 'failed' | 'unconfirmed' | 'nochannel' | 'none'
export type PostRunPhoneState = 'ok' | 'unconfirmed' | 'none'

export type PostRunBylineProps = Readonly<{
  /** 实际发布者（`post.version.writer`，退到殿行的 actorKey）。 */
  publisherKey: string
  post: Readonly<{ title: string; text: string }> | null
  send: PostRunSendState
  phone: PostRunPhoneState
  /** 这一单还在跑：投递还没走到，按钮禁用并说明「还没走到投递」。 */
  running: boolean
  deliver: Readonly<{ channel: string | null; atIso: string | null; retry: number | null }>
  /**
   * 头像＋名字那一行画不画（默认画，符合原型）。殿行已经显示是谁时传 false：
   * 用户 2026-12-12 明确「内容区不要头像＋名字」，只留右上两颗动作。
   */
  showIdentity?: boolean
  /** 兼容旧调用：`showAvatar === false` 等同不画身份行。 */
  showAvatar?: boolean
  resolveText: Resolve
  timeOf: (iso: string) => string
}>

/** 取不到发布者时的退路：巳蛇是发稿台的默认身份（不画占位图、不贴 emoji）。 */
const DEFAULT_PUBLISHER = 'zodiac-snake'

function publisherOf(key: string): Readonly<{ name: string; avatar: string | undefined }> {
  const agentId = key.trim() === '' ? DEFAULT_PUBLISHER : key.trim()
  const role = agentRoles.find((entry) => entry.agentId === agentId)
  return {
    name: role?.title ?? '',
    avatar: actorAvatarOf(agentId) ?? actorAvatarOf(DEFAULT_PUBLISHER)
  }
}

/** 投递明细的一行「标签：值」；没有这个值时画未记录，不省略。 */
function DeliveryRow(input: Readonly<{
  labelKey: string
  value: string | null
  resolveText: Resolve
}>): ReactElement {
  const text = input.resolveText
  return (
    <>
      <span className="post-run__delivery-k">{text(input.labelKey)}</span>
      <span className="post-run__delivery-v">
        {input.value === null
          ? <span className="post-run__unrec" data-kind="field" title={text(POST_RUN_TEXT.unrecordedWhy.field)}>{text(POST_RUN_TEXT.unrecorded)}</span>
          : input.value}
      </span>
    </>
  )
}

export function PostRunByline(props: PostRunBylineProps): ReactElement {
  const text = props.resolveText
  const toast = useToast()
  const publisher = publisherOf(props.publisherKey)
  const disabled = props.running || props.send === 'none' || props.send === 'nochannel'
  const hintKey = props.send === 'nochannel' ? POST_RUN_TEXT.action.sendHint.nochannel : POST_RUN_TEXT.action.sendHint.notyet
  const label = text(sendActionKey(props.send))

  async function copy(): Promise<void> {
    if (props.post === null) return
    try {
      await navigator.clipboard.writeText(`${props.post.title}\n\n${props.post.text}`)
      toast.success({ titleKey: POST_RUN_TEXT.action.copied, resolveText: text })
    } catch {
      toast.info({ titleKey: POST_RUN_TEXT.action.copyFailed, resolveText: text })
    }
  }

  const delivery = (
    <div className="post-run__delivery">
      <span className="post-run__delivery-title">{text(POST_RUN_TEXT.action.delivery.title)}</span>
      <DeliveryRow labelKey={POST_RUN_TEXT.action.delivery.channel} value={props.deliver.channel} resolveText={text} />
      <DeliveryRow labelKey={POST_RUN_TEXT.action.delivery.at} value={props.deliver.atIso === null ? null : props.timeOf(props.deliver.atIso)} resolveText={text} />
      <DeliveryRow labelKey={POST_RUN_TEXT.action.delivery.phone} value={text(POST_RUN_TEXT.phone[props.phone])} resolveText={text} />
      <DeliveryRow labelKey={POST_RUN_TEXT.action.delivery.result} value={label} resolveText={text} />
      <DeliveryRow labelKey={POST_RUN_TEXT.action.delivery.retry} value={props.deliver.retry === null ? null : String(props.deliver.retry)} resolveText={text} />
    </div>
  )

  return (
    <div className="post-run__byline">
      {props.showIdentity === false || props.showAvatar === false
        ? null
        : (
          <>
            {publisher.avatar === undefined
              ? null
              : <img className="post-run__avatar" src={publisher.avatar} alt="" width={22} height={22} />}
            <span className="post-run__byline-name">{publisher.name}</span>
          </>
        )}
      <span className="post-run__byline-actions">
        <IconButton
          icon={Copy}
          size="sm"
          ariaLabelKey={POST_RUN_TEXT.action.copy}
          resolveText={text}
          disabled={props.post === null}
          onSelect={() => { void copy() }}
        />
        {disabled
          ? (
            <Button size="small" className="post-run__send" data-send={props.send} disabled title={text(hintKey)}>
              {label}
            </Button>
          )
          : (
            <Popover
              content={delivery}
              trigger={(trigger) => (
                <Button
                  size="small"
                  className="post-run__send"
                  data-send={props.send}
                  onClick={trigger.onSelect}
                  onMouseEnter={trigger.onMouseEnter}
                  onMouseLeave={trigger.onMouseLeave}
                  onFocus={trigger.onFocus}
                  onBlur={trigger.onBlur}
                  aria-expanded={trigger.expanded}
                >
                  {label}
                </Button>
              )}
            />
          )}
      </span>
    </div>
  )
}

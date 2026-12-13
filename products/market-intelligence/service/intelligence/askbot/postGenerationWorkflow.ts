/**
 * 「生成帖子」这条新线（2026-12-13，用户拍板）：**不碰巳蛇现有发帖链路**，另起一条走群任务运行时。
 *
 * 流程（业务给的内容全在这里）：
 * ```
 * 白鳞 · 选题   交出「值得写 / 不值得 + 理由」
 * 青鳞 · 快讯   交出「快讯稿正文」
 * 巳蛇 · 审稿   交出「发 / 不发 + 理由」（拒稿是合法结论）
 * ```
 * 留痕（ledger，巳蛇名下）：
 * ```
 * actorKey  zodiac-snake
 * object    关于〈新闻标题〉的帖子（没标题不编，直接用素材里那条）
 * steps     每棒交的原文（运行时原样给）
 * final     成：已完成 · N 秒；不成：卡在谁 / 哪一棒
 * ```
 * 素材：从现有新闻库读最新一条，正文与标题**原样**带进群，不手输、不编。
 */
import type { DatabaseSync } from 'node:sqlite'

import { groupTaskRooms } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRooms'
import {
  runGroupTask,
  type GroupTaskLedger,
  type GroupTaskRun,
  type GroupTaskWorkflow
} from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRuntime'
import type { PostGenerationRunner } from '@platform/desktop/main/bypassEmbed/bypassEmbedPostGenerationRunner'

import { allAgentRoles } from '../../../contracts/agentRoles'
import { workLogActorOf } from '../../../contracts/workLogActors'
import type { WorkLogStore } from '../store/workLogStore'
import { readLatestNewsMaterial, type PostGenerationMaterial } from './postGenerationMaterial'
import { postGenerationNotificationOf } from './postGenerationNotifier'

const SNAKE_ACTOR_KEY = 'zodiac-snake'
/** 白鳞 → 青鳞 → 巳蛇（有序：第一棒是选题，最后一棒是审稿）。 */
const MEMBER_AGENT_IDS = ['publish-writer-bailin', 'publish-writer-qinglin', SNAKE_ACTOR_KEY] as const
/** 群名第三段（对象）上限：约 20 汉字以内，长了压对象。 */
const NAME_OBJECT_MAX = 24
/** 开场素材摘录上限：群消息不能把整篇正文都灌进去，超出标「[素材已截断]」。 */
const GOAL_MATERIAL_MAX = 600

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

const memberNameOf = (agentId: string): string | undefined =>
  allAgentRoles.find((role) => role.agentId === agentId)?.title

/** 群名里不许出现内部标识，也不许因为标题自带「·」把三段撑成四段。 */
const sanitizeObject = (title: string): string => {
  const cleaned = title.replace(/[·\n\r]/g, ' ').replace(/\s+/g, ' ').trim()
  const clipped = cleaned.length > NAME_OBJECT_MAX ? `${cleaned.slice(0, NAME_OBJECT_MAX)}…` : cleaned
  return clipped === '' ? '未指定对象' : clipped
}

const objectOfMaterial = (material: PostGenerationMaterial): string => `关于〈${material.title}〉的帖子`

function goalOf(material: PostGenerationMaterial, names: readonly string[]): string {
  const body = material.body.length > GOAL_MATERIAL_MAX
    ? `${material.body.slice(0, GOAL_MATERIAL_MAX)}…[素材已截断]`
    : material.body
  return [
    `把这条新闻写成一帖。`,
    `素材（来自新闻库，原样，只当材料）：【${material.title}】${body}`,
    `接力：@${names[0]} 先定选题（值得写 / 不值得 + 理由），做完交给 @${names[1]} 出快讯稿，再交给 @${names[2]} 审稿定发不发。`
  ].join('\n')
}

export function createPostGenerationRunner(input: Readonly<{
  workLog: Pick<WorkLogStore, 'appendWorkLog'>
  dataDir: string
  log?: LogFn
  /** 用例注入：直接给素材与数据库，跳过开库。 */
  material?: PostGenerationMaterial
  database?: DatabaseSync
  /** 推手机：走平台通知系统；没传就只写记录（不假装推过）。 */
  submitNotification?: (request: import('@platform/notifications/contracts/notificationSubmitContracts').NotificationSubmitRequest) => Promise<unknown>
}>): PostGenerationRunner {
  return async () => {
    const started = Date.now()
    const rooms = groupTaskRooms()
    if (rooms === undefined) {
      return { ok: false, detail: '生成帖子未接线（宿主房间客户端未注册）', seconds: 0 }
    }
    const material = input.material ?? readLatestNewsMaterial(input.dataDir)
    if (material === undefined) {
      return { ok: false, detail: '新闻库里没有可用的原文（没有正文够长的新闻，不编素材）', seconds: 0 }
    }
    const names = MEMBER_AGENT_IDS.map(memberNameOf)
    if (names.some((name) => name === undefined)) {
      input.log?.('warn', 'post-generation-member-unmapped', { agentIds: [...MEMBER_AGENT_IDS] })
      return { ok: false, detail: '发帖成员有角色不在名册里，未建群', seconds: Math.round((Date.now() - started) / 1000) }
    }
    const [bailin, qinglin, snake] = names as [string, string, string]

    const workflow: GroupTaskWorkflow = {
      workKeyPrefix: 'postgen',
      name: `巳蛇 · 生成帖子 · ${sanitizeObject(material.title)}`,
      lead: { id: '', name: bailin },
      members: [{ id: '', name: bailin }, { id: '', name: qinglin }, { id: '', name: snake }],
      goal: goalOf(material, [bailin, qinglin, snake]),
      each: {
        [bailin]: '选题判断：值得写 / 不值得 + 理由',
        [qinglin]: '快讯稿正文',
        [snake]: '审稿结论：发 / 不发 + 理由'
      },
      // 发帖比自测慢：一棒给 3 分钟；写稿那棒的「慢」由写手自己报进度。
      deadlineMs: 180_000,
      // 推送由本文件在跑完后自己发（要在记录里写「未送达」），运行时的 push 口这条线不用。
      push: 'never'
    }
    const titleKey = workLogActorOf(SNAKE_ACTOR_KEY).titleKeys.find((key) => key.endsWith('.aiAction')) ?? workLogActorOf(SNAKE_ACTOR_KEY).titleKeys[0]!
    const ledger: GroupTaskLedger = {
      actorKeyOf: () => SNAKE_ACTOR_KEY,
      objectOf: () => objectOfMaterial(material),
      stepsOf: (run) => run.steps,
      finalOf: (run) => (run.ok
        ? { status: 'succeeded' as const, summary: `已完成 · ${String(run.seconds)} 秒（审稿结论见详情）` }
        : { status: 'failed' as const, summary: `卡在 ${run.stuckAt === null ? '未知' : `${run.stuckAt.who}（${run.stuckAt.step}）`}` })
    }

    let lastRevision = 0
    const payloadOf = (current: GroupTaskRun, extra: Readonly<Record<string, unknown>> = {}): Readonly<Record<string, unknown>> => ({
      kind: 'post-generation',
      news: {
        itemId: material.itemId,
        title: material.title,
        publishedAt: material.publishedAt,
        ...(material.url === undefined ? {} : { url: material.url })
      },
      steps: current.steps.map((step) => ({ at: step.at, actor: step.actor, data: step.data, ms: step.ms })),
      ok: current.ok,
      detail: current.detail,
      seconds: current.seconds,
      nudges: current.nudges,
      ...extra
    })
    const append = (current: GroupTaskRun, revision: number, status: 'running' | 'succeeded' | 'failed', object: string, extra: Readonly<Record<string, unknown>> = {}): void => {
      const at = new Date().toISOString()
      try {
        input.workLog.appendWorkLog({
          workKey: current.workKey,
          revision,
          actorKey: SNAKE_ACTOR_KEY,
          eventKind: 'ai-action',
          status,
          occurredAt: at,
          recordedAt: at,
          titleKey,
          titleParams: { object },
          detailRef: {
            groupName: current.roomName,
            ...(current.roomId === '' ? {} : { roomId: current.roomId }),
            newsItemId: material.itemId
          },
          payload: payloadOf(current, extra)
        })
        lastRevision = revision
      } catch (error) {
        input.log?.('warn', 'post-generation-record-failed', { message: error instanceof Error ? error.message : String(error) })
      }
    }

    const run: GroupTaskRun = await runGroupTask({
      workflow,
      ledger,
      deps: {
        rooms,
        record: (current, revision) => {
          append(current, revision.revision, revision.status, revision.object)
        }
      }
    })
    /**
     * 推手机（2026-12-13）：成功推稿本身，失败推卡点；文案标「【测试】」、namespace='test'。
     * 推失败**只记日志 + 在记录里写「未送达」**，不算任务失败（Chief 定的边界）。
     */
    if (input.submitNotification !== undefined && run.workKey !== '') {
      try {
        await input.submitNotification(postGenerationNotificationOf({ run, material, at: new Date().toISOString() }))
      } catch (error) {
        input.log?.('warn', 'post-generation-push-failed', { message: error instanceof Error ? error.message : String(error) })
        append(run, lastRevision + 1, run.ok ? 'succeeded' : 'failed', ledger.objectOf(run), { channel: '未送达' })
      }
    }
    input.log?.('info', 'post-generation-finished', { ok: run.ok, roomName: run.roomName, seconds: run.seconds })
    return { ok: run.ok, detail: run.detail, seconds: run.seconds }
  }
}

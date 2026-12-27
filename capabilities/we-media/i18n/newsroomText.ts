/**
 * 巳蛇 · 新闻编辑部（S1 真实数据阶段）的中英两套界面文案。
 *
 * 键空间：`pages.weMedia.newsroom.*`，由 `productText` 汇总后经 `resolveText` 注入 capability 组件。
 * 内容数据（帖子标题/正文、候选正文、群名、id、时刻）不在本表；枚举/标签/模板都走这里。
 */
export const newsroomText = {
  'zh-CN': {
    brand: {
      title: '巳蛇 · 新闻编辑部',
      badge: 'NEWSROOM',
      sub: '观潮 / MacroBay · 发帖线'
    },
    loading: '加载中…',
    dash: '—',
    action: {
      retry: '重试',
      retryRun: '重试读取运行状态'
    },
    refresh: {
      stale: '没读到最新，显示的是上一次结果'
    },
    candMenu: {
      aria: '候选操作',
      generate: '生成帖子',
      started: '已用这条候选起单',
      picked: '这条候选已经被挑走了',
      expired: '这条候选刚刚过期了',
      unusable: '这条候选不能作主内容起单',
      failed: '没起来这一单',
      notWired: '生成帖子未接线',
      delete: '删除',
      deleteUsing: '删除（正在使用，不能删）',
      deleted: '已删除这条候选',
      deletePicked: '这条候选正在使用，不能删',
      deleteGone: '这条候选已经不在池里了',
      deleteFailed: '没删成，再试一次',
      deleteNotWired: '删除未接线'
    },
    pill: {
      busy: 'BUSY · {n} 单在跑',
      idle: 'IDLE · 班组待命',
      runUnavailable: '运行状态读不到',
      source: '发帖库 · {drafting} 在编 / {ready} 成稿 / {published} 已发',
      sourceUnavailable: '发帖库 · 读不到'
    },
    postGeneration: {
      label: '生成帖子', running: '正在按评分生成', started: '已开始生成',
      scoring: '候选还在评分，稍后再试', poolEmpty: '现在没有可选的素材',
      unreadable: '读不到候选池，稍后再试', busy: '上一单还在处理，稍后再试',
      failed: '没开始生成，稍后再试',
      notWired: '生成帖子（未接线：主进程桥没连上）'
    },
    stepNo: '{n}/{total}',
    role: {
      snake: '巳蛇', cang: '苍鳞', mo: '墨鳞',
      bai: '白鳞', qing: '青鳞', jin: '金鳞', yin: '银鳞', daotong: '小道童一卦'
    },
    stream: {
      sep: ' · ',
      colon: '：',
      line: '{title}{colon}{result}',
      action: {
        gate: '初评', score: '补评分', recheck: '重评', start: '起单', publish: '发布',
        timeliness: '时效复评', expiry: '到期移出', sync: '候选同步', sweep: '空稿对账',
        revise: '改稿', outcome: '生成结果', readyPush: '推送手机', send: '发送'
      },
      step: {
        initial: '初判', material: '素材单', topic: '三候选', viewpoint: '选观点', kickoff: '开工卡',
        outline: '逻辑大纲', draft: '正文', finalReview: '终审'
      },
      result: {
        gateAccept: '{title} 可写 {score} 分', gateReject: '{title} 不写', gateFailed: '{title} 判定未成',
        gateDropped: '{title} 池已满且分数未高于末位，未进池',
        scoreBatch: '{n} 条已交分', recheck: '{title} 内容变化，重新初评',
        startByScore: '按分', startByUser: '右键', startByChannel: '频道',
        start: '{title}（{source}）',
        published: '{title} 已发出', unconfirmed: '{title} 发出未确认',
        publishFailed: '{title} 没发出去：通道没发出去', publishNoChannel: '{title} 没发出去：没有启用的通道',
        stepDone: '已交', can: '能', cannot: '不能', pass: '过', reject: '不过', unclear: '未写清',
        timelinessExpire: '移出 {title}', timelinessKeep: '保留 {n} 条',
        expiry: '{n} 条', sync: '新增 {n} 条、更新 {m} 条', sweep: '清出 {n} 条',
        reviseNew: '{title} 新版已出', revisePublished: '{title} 已发出',
        reviseFailed: '{title} 没发出去：{reason}',
        draftReady: '{title} 成稿',
        readyPushSent: '{title} 已推送手机', readyPushFailed: '{title} 没推到手机：{reason}',
        readyPushNoChannel: '{title} 没推到手机：没有启用的通道', sendPublished: '{title} 已发',
        outcomeSucceeded: '{title} 成功', outcomeFailed: '{title} 失败', outcomeRefused: '{title} 驳回'
      }
    },
    worklog: {
      title: '最近工作记录',
      loading: '正在读取工作记录…',
      empty: '还没有工作记录',
      error: '这次没读到工作记录',
      actorUnknown: '未记录角色',
      status: {
        queued: '已排队', running: '进行中', succeeded: '已完成',
        failed: '失败', stopped: '已中止', refused: '已拒绝', skipped: '已跳过', unknown: '未记录状态'
      }
    },
    handoff: {
      step: '【{step}】{n}',
      next: '下一棒 → {who}【{step}】',
      done: '收口推送 · 本单完成'
    },
    editor: {
      snakePrefix: '正在审拍 ',
      snakeSuffix: '{n}：{action}',
      watchPrefix: '盯单 ',
      watchBold: '{who}【{step}】',
      watchSuffix: '{n}：{action} · 下一步由巳蛇点名',
      idle: '待命中 · 没有运行中的单',
      runUnavailable: '读不到运行记录',
      currentStepMissing: '有运行中的单 · 当前棒未记录'
    },
    dispatch: {
      name: '小道童一卦',
      status: '调度中',
      statusIdle: '待命',
      statusUnavailable: '状态读不到',
      idleLine: '待命中 · 没有运行中的单',
      unavailableLine: '读不到调度记录',
      currentStepMissingLine: '调度中 · 当前棒未记录',
      groupOpening: '调度中 · 群已开，巳蛇【初判】中 → 初判后我加 苍鳞 + 墨鳞',
      materialRunning: '调度中 · 已加 苍鳞 + 墨鳞 · 苍鳞【素材单】进行中',
      wrapUp: '调度中 · 巳蛇【终审】→ 过即本单完成 · 收口推送',
      snakeCall: '调度中 · 巳蛇点名 → 请 {who} 上【{step}】',
      handoff: '调度中 · {who} 交【{step}】→ 等巳蛇点名【{next}】'
    },
    crew: {
      title: '编辑部班组',
      count: '{n} 个工位 · 两列',
      liveBusy: '{n} 个工位在忙',
      liveIdle: '待命中',
      liveUnavailable: '状态读不到',
      chainSuffix: ' · 本单 {n} 棒',
      statusBusy: '忙',
      statusIdle: '待命',
      post: { bai: '选题', cang: '素材', qing: '快讯', mo: '观点评论', jin: '盘口', yin: '深评' }
    },
    steps: {
      initial: { name: '初判', action: '定值不值发、挑版面与身份' },
      material: { name: '素材单', action: '交干净素材单' },
      candidates: { name: '三候选', action: '交三个观点候选' },
      pickView: { name: '选观点', action: '拍板用哪一个观点' },
      kickoff: { name: '开工卡', action: '填开工卡 14 项' },
      outline: { name: '逻辑大纲', action: '单独交逻辑大纲' },
      body: { name: '正文', action: '按母本写正文' },
      title: { name: '标题', action: '交成品标题' },
      finalReview: { name: '终审', action: '审正文与标题：只审对错' },
      reviewCard: { name: '审卡与大纲', action: '审开工卡与逻辑大纲' },
      reviewBody: { name: '审正文', action: '审正文' },
      reviewTitle: { name: '审标题', action: '审标题' }
    },
    steps3: {
      initial: { action: '定角度，交 brief 与素材包' },
      body: { action: '一棒交成品标题与正文' },
      finalReview: { action: '读者试读与事实核对' }
    },
    pool: {
      materialTitle: '候选素材',
      materialSub: '先积累 · 待选用',
      viewTitle: '候选观点',
      viewSub: '先积累 · 待巳蛇选',
      meta: '入库 {N}',
      materialEmpty: '还没有候选素材：通过巳蛇初读的会出现在这里',
      viewEmpty: '还没有候选观点：通过巳蛇初读的会出现在这里',
      materialError: '这次没读到候选素材',
      viewError: '这次没读到候选观点',
      detailError: '这一条候选的详情这次没读到',
      providerMissing: '提交方未记录',
      content: { text: '文字', link: '链接', image: '图片' },
      sourceUnavailable: '来源读不到',
      validityHours: '{n} 小时',
      validityUntil: '{time} 到期',
      unrecordedReason: '未记录理由',
      imageUnavailable: '图片这次没读到',
      linkMissing: '未记录原始链接',
      stateMaterial: '待选用',
      stateView: '待巳蛇选',
      stateUsing: '正在使用',
      stateReadNo: '初读不写',
      score: {
        tag: '{n} 分',
        unrated: '未评分',
        basisTitle: '评分依据',
        totalLabel: '总分',
        originLabel: '评分来源',
        origin: { gate: '初评', backfill: '补评', recheck: '重评' },
        scoredAtLabel: '评分时间',
        dim: {
          money: '钱 / 下一步',
          figure: '话题人物 / 主体',
          drama: '冲突 · 戏',
          timing: '时效 · 当场',
          evidence: '细节可核',
          audience: '受众'
        },
        timingFolded: '时效·当场当前为 0',
        timingReason: { windowExpired: '时效窗口已到期', offBoard: '热点已掉榜' },
        reasonLabel: '初评理由'
      },
      sourceLabel: '来源',
      sourceNone: '来源未记录',
      noMaterial: '素 {n}',
      noView: '观 {n}',
      provider: {
        label: '提供方',
        module: { who: '其他模块', kind: '模块提供' },
        agent: { who: '其他 agent', kind: '其他 agent 的分析结论' },
        hou: { who: '申猴', kind: '申猴抓到的新闻' },
        image: { who: '用户', kind: '用户在网上看到的图' },
        link: { who: '用户', kind: '用户在网上看到的博客链接' },
        user: { who: '用户', kind: '用户提供' }
      },
      channel: { hot: '热点', x: 'X', news: '舆情' },
      sourceTag: { dragon: '辰龙', dog: '戌狗', rooster: '酉鸡', ox: '丑牛' },
      intake: {
        canWrite: '能不能写',
        validityLabel: '有效期',
        lifeLabel: '当前有效状态',
        firstReaderLabel: '初读者',
        firstReaderValue: '巳蛇 · 编辑部主任',
        judgedAt: '初读时刻',
        reason: '初评理由'
      },
      write: { yes: '可写', no: '不写' },
      validity: {
        '24h': '24 小时', '12h': '12 小时', '48h': '48 小时',
        '3d': '3 天', '7d': '7 天',
        nextData: '至下次数据公布', none: '不设'
      },
      life: { ok: '有效', soon: '将过期', gone: '已过期', no: '不入库' },
      ureq: {
        label: '用户口头要求',
        cardValue: '未记录用户口头要求',
        blockTitle: '用户随这条附上的要求',
        blockBody: '未记录用户口头要求'
      },
      detail: {
        kickerMaterial: '候选素材 · 详情 · 尚未成帖',
        kickerView: '候选观点 · 详情 · 尚未成帖',
        textTitleMaterial: '素材全文',
        textTitleView: '观点全文',
        position: '池内第 {n} / {total} 条',
        typeLabel: '类型',
        statusLabel: '状态',
        statusRejected: '初读判不写 · 不入库',
        statusStored: '已入库积累 · 尚未进入在编订单',
        intakeTitle: '巳蛇初读 · 落库前',
        flowDelivered: '提供方送达',
        flowFirstRead: '巳蛇初读',
        flowStore: '落库进候选池',
        flowReject: '判不写 · 不入库',
        flowExpire: '到期移出',
        intakeNoteMaterial: '素材落库前由巳蛇初读一次，判断能不能写、有效期多长；判不写的不入库，到期的移出候选池，避免库里无限积累。',
        intakeNoteView: '观点落库前由巳蛇初读一次，判断能不能写、有效期多长；判不写的不入库，到期的移出候选池，避免库里无限积累。',
        accumulationTitle: '积累说明',
        accumulationBody: '素材和观点先在候选池里积累，不来一条就写一篇；由巳蛇从池里挑进在编订单。提供方可以是其他模块、其他 agent 的分析结论、申猴抓到的新闻，或用户给的文字、网上看到的图和博客链接。',
        accumulationBack: '点在编订单或成稿与已发，这里换回帖子详情。',
        mediaImageTitle: '图片预览',
        mediaImageLabel: '图片',
        mediaImageEmpty: '图片未提供',
        mediaLinkTitle: '原始链接',
        mediaLinkLabel: '链接',
        mediaLinkEmpty: '链接未提供'
      }
    },
    writing: {
      title: '在编订单',
      sub: 'drafting · 标题正文为空的不编造',
      meta: '{n} 单 · 最新 {time}',
      rank: '编',
      kind: 'drafting',
      words: '正文 {n} 字',
      titleEmpty: '（标题尚未写出）',
      idPrefix: 'id ',
      updatedPrefix: '更新 ',
      empty: '当前没有 drafting 单'
    },
    published: {
      title: '成稿与已发',
      sub: '成稿 → 已发 · 新 → 旧',
      meta: '成稿 {ready} · 已发 {published} · 最新 {time}',
      badge: '已发',
      badgeReady: '成稿',
      send: '发送',
      sendFailed: '没标成已发，再试一次',
      words: '{n} 字',
      untitled: '（无标题）',
      daysep: '{year} 年 {month} 月 {day} 日',
      empty: '还没有成稿或已发成帖'
    },
    detail: {
      empty: '点选候选素材、候选观点、在编订单或成稿/已发帖子，查看详情',
      kickerWriting: '在编订单 · drafting',
      kickerPublished: '已发成帖 · published',
      kickerReady: '成稿 · ready',
      titleEmpty: '标题尚未写出',
      untitled: '（无标题）',
      chipWriting: 'drafting',
      chipPublished: '已发',
      chipReady: '成稿',
      chipUpdated: '更新 {time}',
      chipId: 'id {id}',
      chipWords: '{n} 字',
      sectionBody: '正文',
      sectionBodyFinal: '正文（库内定稿）',
      sectionWriter: '写手字段',
      bodyEmpty: '这一单的标题和正文都还没有，只显示状态与 id。',
      bodyEmptyBody: '这一单还没有正文。',
      writerLine: '这一单没有记录写手。',
      writerValue: '记录写手：{name}',
      listError: '这次没读到发帖记录',
      detailError: '这一单的详情这次没读到'
    },
    detailDetails: {
      open: '细节',
      title: '生成详情',
      loading: '正在读取生成详情…',
      error: '这次没读到这一单的生成详情',
      empty: '这一单没有生成记录'
    },
    flow: {
      sid: '【{step}】'
    }
  },
  'en-US': {
    brand: {
      title: 'Snake · Newsroom',
      badge: 'NEWSROOM',
      sub: 'MacroBay · post pipeline'
    },
    loading: 'Loading…',
    dash: '—',
    action: {
      retry: 'Retry',
      retryRun: 'Retry reading run status'
    },
    refresh: {
      stale: "Couldn't refresh — showing the last result"
    },
    candMenu: {
      aria: 'Candidate actions',
      generate: 'Generate post',
      started: 'Post started from this candidate',
      picked: 'This candidate has already been picked',
      expired: 'This candidate has just expired',
      unusable: "This candidate can't be used as the main content",
      failed: "Couldn't start the post",
      notWired: 'Generate post is not wired',
      delete: 'Delete',
      deleteUsing: "Delete (in use — can't delete)",
      deleted: 'Candidate deleted',
      deletePicked: "This candidate is in use and can't be deleted",
      deleteGone: 'This candidate is no longer in the pool',
      deleteFailed: "Couldn't delete — try again",
      deleteNotWired: 'Delete is not wired'
    },
    pill: {
      busy: 'BUSY · {n} running',
      idle: 'IDLE · crew standing by',
      runUnavailable: 'Run status unavailable',
      source: 'Post library · {drafting} drafting / {ready} ready / {published} published',
      sourceUnavailable: 'Post library · unavailable'
    },
    postGeneration: {
      label: 'Generate post', running: 'Starting with the top score', started: 'Generation started',
      scoring: 'Candidates are still being scored · try again later',
      poolEmpty: 'No candidate is selectable right now',
      unreadable: "Couldn't read the candidate pools · try again later",
      busy: 'Still processing the last post · try again later',
      failed: "Couldn't start generation · try again later",
      notWired: 'Generate post (not wired: the main-process bridge is not connected)'
    },
    stepNo: '{n}/{total}',
    role: {
      snake: 'Snake', cang: 'Canglin', mo: 'Molin',
      bai: 'Bailin', qing: 'Qinglin', jin: 'Jinlin', yin: 'Yinlin', daotong: 'Daotong Yigua'
    },
    stream: {
      sep: ' · ',
      colon: ': ',
      line: '{title}{colon}{result}',
      action: {
        gate: 'Initial review', score: 'Backfill score', recheck: 'Re-review', start: 'Start order',
        publish: 'Publish', timeliness: 'Timeliness review', expiry: 'Expiry sweep',
        sync: 'Candidate sync', sweep: 'Empty draft sweep', revise: 'Revision', outcome: 'Generation result',
        readyPush: 'Phone push', send: 'Send'
      },
      step: {
        initial: 'Initial judgement', material: 'Material sheet', topic: 'Three candidates',
        viewpoint: 'Pick angle', kickoff: 'Kickoff card', outline: 'Outline',
        draft: 'Draft', finalReview: 'Final review'
      },
      result: {
        gateAccept: '{title} writable {score} pts', gateReject: '{title} not writing', gateFailed: '{title} judgement failed',
        gateDropped: '{title} not added: pool full and score below last',
        scoreBatch: '{n} scored', recheck: '{title} content changed, re-reviewing',
        startByScore: 'by score', startByUser: 'right-click', startByChannel: 'channel',
        start: '{title} ({source})',
        published: '{title} published', unconfirmed: '{title} sent (unconfirmed)',
        publishFailed: '{title} not sent: channel delivery failed', publishNoChannel: '{title} not sent: no enabled channel',
        stepDone: 'submitted', can: 'can', cannot: 'cannot', pass: 'pass', reject: 'reject', unclear: 'unclear',
        timelinessExpire: 'removed {title}', timelinessKeep: '{n} kept',
        expiry: '{n}', sync: '{n} added, {m} updated', sweep: '{n} removed',
        reviseNew: '{title} new version ready', revisePublished: '{title} published',
        reviseFailed: '{title} not sent: {reason}',
        draftReady: '{title} ready',
        readyPushSent: '{title} pushed to phone', readyPushFailed: '{title} phone push failed: {reason}',
        readyPushNoChannel: '{title} not pushed: no enabled channel', sendPublished: '{title} published',
        outcomeSucceeded: '{title} succeeded', outcomeFailed: '{title} failed', outcomeRefused: '{title} refused'
      }
    },
    worklog: {
      title: 'Recent work log',
      loading: 'Loading work records…',
      empty: 'No work entries yet',
      error: "Couldn't read the work log",
      actorUnknown: 'Role not recorded',
      status: {
        queued: 'Queued', running: 'Running', succeeded: 'Succeeded',
        failed: 'Failed', stopped: 'Abandoned', refused: 'Refused', skipped: 'Skipped', unknown: 'Status unknown'
      }
    },
    handoff: {
      step: '[{step}] {n}',
      next: 'Next → {who} [{step}]',
      done: 'Wrap-up push · post complete'
    },
    editor: {
      snakePrefix: 'Reviewing ',
      snakeSuffix: '{n}: {action}',
      watchPrefix: 'Watching ',
      watchBold: '{who} [{step}]',
      watchSuffix: '{n}: {action} · Snake names the next step',
      idle: 'Standing by · no order running',
      runUnavailable: 'Run records unavailable',
      currentStepMissing: 'Running orders · current step not recorded'
    },
    dispatch: {
      name: 'Daotong Yigua',
      status: 'Dispatching',
      statusIdle: 'Standing by',
      statusUnavailable: 'Status unavailable',
      idleLine: 'Standing by · no order running',
      unavailableLine: 'Dispatch records unavailable',
      currentStepMissingLine: 'Dispatching · current step not recorded',
      groupOpening: 'Dispatching · Group opened; Snake is on [First review] → I add Canglin + Molin after that',
      materialRunning: 'Dispatching · Canglin + Molin added · Canglin is on [Material list]',
      wrapUp: 'Dispatching · Snake [Final review] → pass completes the post · wrap-up push',
      snakeCall: 'Dispatching · Snake calls → ask {who} to take [{step}]',
      handoff: 'Dispatching · {who} hands over [{step}] → waiting for Snake to call [{next}]'
    },
    crew: {
      title: 'Editorial crew',
      count: '{n} stations · two columns',
      liveBusy: '{n} stations active',
      liveIdle: 'Standing by',
      liveUnavailable: 'Status unavailable',
      chainSuffix: ' · this order · {n} steps',
      statusBusy: 'Busy',
      statusIdle: 'Standing by',
      post: { bai: 'Topics', cang: 'Material', qing: 'Flash', mo: 'Commentary', jin: 'Order book', yin: 'Deep review' }
    },
    steps: {
      initial: { name: 'First review', action: 'Decide whether it is worth posting; pick layout and identity' },
      material: { name: 'Material list', action: 'Hand in a clean material list' },
      candidates: { name: 'Three angles', action: 'Hand in three angle candidates' },
      pickView: { name: 'Pick angle', action: 'Pick the angle to use' },
      kickoff: { name: 'Kickoff card', action: 'Fill the 14 kickoff-card fields' },
      outline: { name: 'Logic outline', action: 'Hand in the logic outline separately' },
      body: { name: 'Body', action: 'Write the body from the master draft' },
      title: { name: 'Title', action: 'Hand in the final title' },
      finalReview: { name: 'Final review', action: 'Review body and title: correctness only' },
      reviewCard: { name: 'Card and outline', action: 'Review card and outline' },
      reviewBody: { name: 'Body review', action: 'Review body' },
      reviewTitle: { name: 'Title review', action: 'Review title' }
    },
    steps3: {
      initial: { action: 'Set the angle; hand in the brief and source pack' },
      body: { action: 'Deliver the final title and body in one step' },
      finalReview: { action: 'Reader test-read and fact check' }
    },
    pool: {
      materialTitle: 'Candidate material',
      materialSub: 'Accumulated · awaiting selection',
      viewTitle: 'Candidate angles',
      viewSub: "Accumulated · awaiting Snake's pick",
      meta: 'In library {N}',
      materialEmpty: 'No candidate material yet: items that pass Snake\'s first read will appear here',
      viewEmpty: 'No candidate angles yet: items that pass Snake\'s first read will appear here',
      materialError: "Couldn't read material candidates",
      viewError: "Couldn't read viewpoint candidates",
      detailError: "Couldn't read this candidate's details",
      providerMissing: 'Provider not recorded',
      content: { text: 'Text', link: 'Link', image: 'Image' },
      sourceUnavailable: 'Source unavailable',
      validityHours: '{n} hours',
      validityUntil: 'Expires {time}',
      unrecordedReason: 'No reason recorded',
      imageUnavailable: 'Image unavailable this time',
      linkMissing: 'No source link recorded',
      stateMaterial: 'Awaiting use',
      stateView: "Awaiting Snake's pick",
      stateUsing: 'In use',
      stateReadNo: 'Not writing',
      score: {
        tag: '{n} pts',
        unrated: 'Not scored',
        basisTitle: 'Scoring basis',
        totalLabel: 'Total',
        originLabel: 'Score source',
        origin: { gate: 'Initial review', backfill: 'Backfill', recheck: 'Re-review' },
        scoredAtLabel: 'Scored at',
        dim: {
          money: 'Money / next step',
          figure: 'Figure / subject',
          drama: 'Conflict / drama',
          timing: 'Timeliness / now',
          evidence: 'Verifiable detail',
          audience: 'Audience'
        },
        timingFolded: 'Timeliness / now is 0',
        timingReason: { windowExpired: 'Timing window expired', offBoard: 'No longer on the hot list' },
        reasonLabel: 'Initial review reason'
      },
      sourceLabel: 'Source',
      sourceNone: 'Source not recorded',
      noMaterial: 'M {n}',
      noView: 'V {n}',
      provider: {
        label: 'Provider',
        module: { who: 'Other module', kind: 'Module submission' },
        agent: { who: 'Other agent', kind: 'Analysis by another agent' },
        hou: { who: 'Monkey', kind: 'News gathered by Monkey' },
        image: { who: 'User', kind: 'Image the user found online' },
        link: { who: 'User', kind: 'Blog link the user found online' },
        user: { who: 'User', kind: 'Provided by the user' }
      },
      channel: { hot: 'Hot topic', x: 'X', news: 'Sentiment' },
      sourceTag: { dragon: 'Dragon', dog: 'Dog', rooster: 'Rooster', ox: 'Ox' },
      intake: {
        canWrite: 'Can write?',
        validityLabel: 'Valid for',
        lifeLabel: 'Current validity',
        firstReaderLabel: 'First reader',
        firstReaderValue: 'Snake · Editor-in-Chief',
        judgedAt: 'First read at',
        reason: 'Initial review reason'
      },
      write: { yes: 'Writable', no: 'Do not write' },
      validity: {
        '24h': '24 hours', '12h': '12 hours', '48h': '48 hours',
        '3d': '3 days', '7d': '7 days',
        nextData: 'Until next data release', none: 'Not set'
      },
      life: { ok: 'Valid', soon: 'Expiring soon', gone: 'Expired', no: 'Not stored' },
      ureq: {
        label: 'User verbal request',
        cardValue: 'No user request recorded',
        blockTitle: 'Request attached to this item',
        blockBody: 'No user request recorded'
      },
      detail: {
        kickerMaterial: 'Candidate material · Details · not yet a post',
        kickerView: 'Candidate angle · Details · not yet a post',
        textTitleMaterial: 'Full material text',
        textTitleView: 'Full angle text',
        position: 'Item {n} / {total} in the pool',
        typeLabel: 'Type',
        statusLabel: 'Status',
        statusRejected: 'First read: do not write · not stored',
        statusStored: 'Stored in the pool · not yet picked for an order',
        intakeTitle: 'Snake first read · before storing',
        flowDelivered: 'Provider delivers',
        flowFirstRead: 'Snake first read',
        flowStore: 'Stored in the candidate pool',
        flowReject: 'Do not write · not stored',
        flowExpire: 'Removed on expiry',
        intakeNoteMaterial: 'Before material is stored, Snake reads it once to decide whether it can be written and for how long; items judged not writable are not stored, and expired items leave the candidate pool so the library does not grow without bound.',
        intakeNoteView: 'Before an angle is stored, Snake reads it once to decide whether it can be written and for how long; items judged not writable are not stored, and expired items leave the candidate pool so the library does not grow without bound.',
        accumulationTitle: 'How the pool accumulates',
        accumulationBody: 'Material and angles accumulate in the candidate pool first, instead of writing a post for every incoming item; Snake picks from the pool into a drafting order. Providers can be other modules, another agent’s analysis, news gathered by Monkey, or text, images, and blog links provided by the user.',
        accumulationBack: 'Select a drafting order or a ready/published post to switch back to its details.',
        mediaImageTitle: 'Image preview',
        mediaImageLabel: 'Image',
        mediaImageEmpty: 'No image provided',
        mediaLinkTitle: 'Original link',
        mediaLinkLabel: 'Link',
        mediaLinkEmpty: 'No link provided'
      }
    },
    writing: {
      title: 'Drafting',
      sub: 'drafting · blank titles and bodies are not invented',
      meta: '{n} posts · latest {time}',
      rank: 'D',
      kind: 'drafting',
      words: 'Body {n} chars',
      titleEmpty: '(Title not written yet)',
      idPrefix: 'id ',
      updatedPrefix: 'Updated ',
      empty: 'No drafting posts right now'
    },
    published: {
      title: 'Ready & published',
      sub: 'Ready → Published · new to old',
      meta: 'Ready {ready} · Published {published} · Latest {time}',
      badge: 'Published',
      badgeReady: 'Ready',
      send: 'Send',
      sendFailed: "Couldn't mark it published — try again",
      words: '{n} chars',
      untitled: '(Untitled)',
      daysep: '{month}/{day}/{year}',
      empty: 'No ready or published posts yet'
    },
    detail: {
      empty: 'Select a candidate, a drafting order, or a ready/published post to see its detail.',
      kickerWriting: 'Drafting · drafting',
      kickerPublished: 'Published · published',
      kickerReady: 'Ready · ready',
      titleEmpty: 'Title not written yet',
      untitled: '(Untitled)',
      chipWriting: 'drafting',
      chipPublished: 'Published',
      chipReady: 'Ready',
      chipUpdated: 'Updated {time}',
      chipId: 'id {id}',
      chipWords: '{n} chars',
      sectionBody: 'Body',
      sectionBodyFinal: 'Body (final copy)',
      sectionWriter: 'Writer field',
      bodyEmpty: 'No title or body yet; only the status and id are shown.',
      bodyEmptyBody: 'No body yet.',
      writerLine: 'No writer is recorded for this post.',
      writerValue: 'Recorded writer: {name}',
      listError: "Couldn't read post records",
      detailError: "Couldn't read this post's details"
    },
    detailDetails: {
      open: 'Details',
      title: 'Generation details',
      loading: 'Loading generation details…',
      error: "Couldn't read this order's generation details",
      empty: 'No generation record for this order'
    },
    flow: {
      sid: '[{step}]'
    }
  }
} as const

export type NewsroomTextLanguage = 'zh-CN' | 'en-US'

function flattenNewsroomText(node: unknown, prefix: string, into: Map<string, string>): void {
  if (typeof node === 'string') {
    into.set(prefix, node)
    return
  }
  if (Array.isArray(node)) {
    node.forEach((item, index) => flattenNewsroomText(item, `${prefix}.${index}`, into))
    return
  }
  if (node !== null && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      flattenNewsroomText(value, prefix === '' ? key : `${prefix}.${key}`, into)
    }
  }
}

const NEWSROOM_TABLES: Record<NewsroomTextLanguage, ReadonlyMap<string, string>> = {
  'zh-CN': (() => { const map = new Map<string, string>(); flattenNewsroomText(newsroomText['zh-CN'], '', map); return map })(),
  'en-US': (() => { const map = new Map<string, string>(); flattenNewsroomText(newsroomText['en-US'], '', map); return map })()
}

export function newsroomTextKeys(language: NewsroomTextLanguage): ReadonlySet<string> {
  return new Set(NEWSROOM_TABLES[language].keys())
}

function formatNewsroomText(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : String(value)
  })
}

/** 按点分路径查本表；未知键返回空串（不回退成键名），与产品/平台文案解析同一口径。 */
export function resolveNewsroomText(
  language: NewsroomTextLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  const table = NEWSROOM_TABLES[language]
  if (table === undefined) return ''
  const template = table.get(key) ?? ''
  if (template === '') return ''
  return formatNewsroomText(template, params)
}

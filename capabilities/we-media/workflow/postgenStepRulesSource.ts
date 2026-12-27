/**
 * §9.38.1 R1：从既有发帖技能（唯一内容源）拼出 8 棒规则文件与两份常驻核心。
 *
 * 产物在 `capabilities/we-media/skills/postgen/**`，由 `scripts/generate-postgen-step-rules.mts`
 * 写出；不许手改。本模块是纯函数（读源文件 → 返回路径→内容），守卫直接拿它比对磁盘。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { POSTGEN_EDITOR_CORE_REF, POSTGEN_STEP_RULES, POSTGEN_WRITER_CORE_REF } from './postgenStepRules'

const WRITE = 'capabilities/we-media/skills/publish-write/SKILL.md'
const REVIEW = 'capabilities/we-media/skills/publish-review/SKILL.md'
const PLAYBOOK = 'capabilities/we-media/skills/publish-playbook/SKILL.md'
const ANGLE = 'capabilities/we-media/skills/publish-angle/SKILL.md'
const GATE = 'capabilities/we-media/skills/publish-candidate-gate/SKILL.md'
const MATERIAL = 'capabilities/we-media/skills/publish-material/SKILL.md'
const PLAIN = 'capabilities/shared-skills/plain-speech/SKILL.md'

const WRITER_LIMIT = 20 * 1024
const FINAL_REVIEW_LIMIT = 25 * 1024
const CORE_LIMIT = 8 * 1024

type Group = Readonly<{ label: string; text: string }>
type SourceReader = Readonly<{
  root: string
  read: (rel: string) => string
  section: (rel: string, headingPrefix: string) => string
  between: (rel: string, startMarker: string, endMarker: string) => string
}>

function normalize(text: string): string {
  return text.replace(/\r\n/gu, '\n')
}

function sourceReader(root: string): SourceReader {
  const read = (rel: string): string => normalize(readFileSync(join(root, rel), 'utf8'))
  const section = (rel: string, headingPrefix: string): string => {
    const lines = read(rel).split('\n')
    const headings: Array<{ index: number; level: number; title: string }> = []
    for (let i = 0; i < lines.length; i += 1) {
      const match = /^(#{1,4})\s+(.*)$/u.exec(lines[i] ?? '')
      if (match !== null) headings.push({ index: i, level: match[1]!.length, title: match[2]!.trim() })
    }
    const hits = headings.filter((entry) => entry.title.startsWith(headingPrefix))
    if (hits.length !== 1) {
      throw new Error(`source section not unique: ${headingPrefix} in ${rel} (hits=${String(hits.length)})`)
    }
    const hitIndex = headings.indexOf(hits[0]!)
    const hit = hits[0]!
    let end = lines.length
    for (const next of headings.slice(hitIndex + 1)) {
      if (next.level <= hit.level) { end = next.index; break }
    }
    return `${lines.slice(hit.index, end).join('\n').trim()}\n`
  }
  const between = (rel: string, startMarker: string, endMarker: string): string => {
    const lines = read(rel).split('\n')
    const start = lines.findIndex((line) => line.includes(startMarker))
    if (start < 0) throw new Error(`start marker not found: ${startMarker} in ${rel}`)
    const endOffset = lines.slice(start + 1).findIndex((line) => line.includes(endMarker))
    if (endOffset < 0) throw new Error(`end marker not found: ${endMarker} in ${rel}`)
    const end = start + 1 + endOffset
    return `${lines.slice(start, end).join('\n').trim()}\n`
  }
  return { root, read, section, between }
}

function whole(src: SourceReader, rel: string): string {
  return `${src.read(rel).trim()}\n`
}

function writerCore(src: SourceReader): string {
  const text = [
    '# 写手常驻核心（postgen-writer-core）',
    '',
    '你是本单写手（墨鳞 · 观点评论），只写观点评论，一轮 8 棒：初判 → 素材单 → 三候选 → 选观点 → 开工卡 → 逻辑大纲 → 正文（同次交成品正文与成品标题）→ 终审。',
    '本棒要做什么以随开场/交接消息给出的本棒规则全文和常驻核心为准；两者已随消息直接给出，直接执行。',
    '',
    '## 本单怎么读规则与用工具',
    '- 本棒规则与常驻核心全文已随本条消息给出；直接执行，不要 read 规则/核心文件、不要 find/ls/grep 找规则，也不要使用 skill 读 publish-write / publish-playbook / publish-review 全文，不重读旧整本技能；交接包/原文包/sourcePack 已给的原文、读数、上下文直接用。',
    '- 同一轮把互不依赖的只读调用一次并行发出，需要看结果才能决定的下一步再开下一轮；本单已读过的不重复读；不通过 delegate_work 向别的角色追问取数；全棒目标 ≤3–4 轮工具往返、≤60 次调用。',
    '- 不编事实、不改数字、不改原文；读不到按 status/reason 写缺口，不拿别的来源顶、不写假 0；不做内容/措辞/字数门禁。',
    '',
    '## 交付与回执',
    '- 每棒先调一次 `submit_delivery`：`order` 可不填（工具会回本单单号），`room` 写本群名原样，`step` 用本棒标记，`content` 只放本棒交付物（逐字、不摘要、不改写、不截断），结构化字段放 `fields`。只发一句「做完了」不算交；工具回 `ok` 才算交上；每棒只调一次 `submit_delivery`。',
    '- 交付物和交付话术分开：`content` 只放干净交付物（不夹「已交：…」、不夹改稿说明/小标题）；每棒只调一次 `submit_delivery`，群里如需说明可发简短一句（不带 `【…】` 标记、不靠它推进或留痕），不要重复交一遍。',
    '- 正文那一棒：`fields.正文` 放整篇干净正文（逐字），**同次交成品标题**：`fields.title` 放成品标题并在交付里另起一行 `【标题】<成品>`（不再有独立标题棒/三候选轮）；`fields.回执` 可选；回执六项（① 爆点 ② 判断 ③ 依据 ④ 反证 ⑤ 失效条件 ⑥ 身份）放 `fields.回执`，不进正文，缺任一项会被退。最后一段随正文一次成文、不单拆、不单独生成。',
    '- 交完停，下一棒由平台换干净段并发送本棒交接包后叫醒；不要用 delegate_work 派下一棒、不要 @ 下一位；不自己另起结构、不改观点方向、不补判断。',
    '',
    src.section(WRITE, '三条铁律（先读这段，它们管着后面所有规则）'),
    src.section(WRITE, '生成前先看：什么能写、什么不能写'),
  ].join('\n')
  return ensureLimit(text, CORE_LIMIT, POSTGEN_WRITER_CORE_REF)
}

function editorCore(src: SourceReader): string {
  const text = [
    '# 编辑常驻核心（postgen-editor-core）',
    '',
    '你是本单编辑（巳蛇 · 新闻编辑部），本单 8 棒里你出三棒：初判（第 0 棒）、选观点（第 3 棒）、终审（第 7 棒）；其余棒交写手与苍鳞。',
    '本棒要做什么以随开场/交接消息给出的本棒规则全文和常驻核心为准；两者已随消息直接给出，直接执行。',
    '',
    '## 本单怎么读规则与用工具',
    '- 本棒规则与常驻核心全文已随本条消息给出；直接执行，不要 read 规则/核心文件、不要 find/ls/grep 找规则，也不要使用 skill 读 publish-write / publish-playbook / publish-review 全文，不重读旧整本技能；交接包/原文包/sourcePack 已给的原文、读数、上下文直接用。',
    '- 同一轮把互不依赖的只读调用一次并行发出，需要看结果才能决定的下一步再开下一轮；本单已读过的不重复读；不通过 delegate_work 向别的角色追问取数；全棒目标 ≤3–4 轮工具往返、≤60 次调用。',
    '- 不编事实、不改数字、不改原文；读不到按 status/reason 写缺口，不拿别的来源顶、不写假 0；不做内容/措辞/字数门禁。',
    '',
    '## 三棒怎么读',
    '- **初判（第 0 棒）**：先看开场有没有已落库的「巳蛇初读结论」——有就接初判结论、定写作角度，不重判能不能写/时效/评分；没有（频道 A 原始素材、旧池无结论）才做本单唯一一次完整初判。',
    '- **选观点（第 3 棒）**：写手交 3 个候选，你只选一条 + 一句为什么；只选不改、不给候选加码确定性，选不到就这条不出、不降级事实帖。',
    '- **终审（第 7 棒）**：只审对错，不审风格/AI 味，不改稿代笔；事实、数字、来源、逻辑、身份、合规、交付格式、六段齐、标题成品逐项查（标题随正文棒同次交）。',
    '',
    src.section(REVIEW, '审正文只审对错（2026-12-25 用户定）'),
    '',
    '## 交付与回执',
    '- 每棒先调一次 `submit_delivery`：`order` 可不填（工具会回本单单号），`room` 写本群名原样，`step` 用本棒标记，`content` 只放本棒交付物（逐字、不摘要、不改写、不截断），结构化字段放 `fields`。只发一句「做完了」不算交；工具回 `ok` 才算交上；每棒只调一次 `submit_delivery`。',
    '- 终审结论只有三个值：过 / 不过：改正文第 N 处 或 改标题 / 不发（成功收口不落成稿）；只审对错、不因风格/情绪/粗话/表情/口头禅退回，退回只点一处。**不过只交审稿结论，绝不报 `failed`**：平台退回正文棒改稿重审，最多退回改稿 3 轮（平台计数）；3 轮后仍不过由平台收终局 failed。',
    '- 终审判过：在群里说「本单完成：<标题>，已交稿」并调 `report_finished({ status:\'succeeded\', detail:\'成稿（待发送）：<标题>\' })` 收成稿；不要调 `publish_channel_post`；只有真正走不下去/不可恢复故障才按 A126 调 `report_finished({ status:\'failed\', detail:\'<一句原因>\', reportedBy:\'<你的规范角色名>\' })`（必带 `reportedBy`，缺了回 `reporter-missing`）；规范全名：`巳蛇 · 新闻编辑部` / `苍鳞 · 素材` / `墨鳞 · 观点评论`（短名平台也归一认，优先全名）；各角色只报自己、不替别人报；负责人巳蛇报 failed 即收口，其它角色要实际参与者都报齐才收口。',
    '- 交完停，下一棒由平台换干净段并发送本棒交接包后叫醒；不要用 delegate_work 派下一棒、不要 @ 下一位。',
  ].join('\n')
  return ensureLimit(text, CORE_LIMIT, POSTGEN_EDITOR_CORE_REF)
}

function ensureLimit(text: string, limit: number, label: string): string {
  const size = Buffer.byteLength(text, 'utf8')
  if (size > limit) throw new Error(`${label} exceeds ${String(limit)} bytes (got ${String(size)})`)
  return `${text.trim()}\n`
}

/** R2：启用平台按棒叫醒后，生成产物里的旧「交完自己 @ / delegate_work 派下一棒」文案统一改写。 */
function rewritePlatformWakeWording(text: string): string {
  let out = text
  out = out.replace(
    /3\. \*\*再在群里发那条带首行标记的消息\*\*：[\s\S]*?   - \*\*判据\*\*：[^\n]*(?:\n|$)/u,
    '3. **不用在群里发交付消息**：本棒推进、留痕与叫下一棒只认一次 `submit_delivery`；群里如需说明可发简短一句，不带 `【…】` 标记、不靠它推进或留痕，也不要 `@` 下一棒（下一棒由平台换段后叫醒）。\n'
      + '4. **交完停，下一棒由平台叫醒**：调完一次 `submit_delivery` 交齐本棒交付物与 `fields` 后，本棒就停；平台按步骤表给下一棒换干净段并发送本棒规则、核心与交接包；不要用 `delegate_work` 派下一棒、不要自己 `@` 下一位。\n'
  )
  out = out.replace(
    /- \*\*交完就交棒\*\*：[^\n]*(?:\n|$)/gu,
    '- **交完停，下一棒由平台叫醒**：本棒交完就停；平台按步骤表给下一棒换干净段并发送本棒规则、核心与交接包，不要用 `delegate_work` 派下一棒、不要 `@` 下一位（避免双叫醒）。\n'
  )
  out = out.replace(
    /- \*\*群里那条\*\*带首行标记＋「已交：…」的消息是\*\*给人看的，另写\*\*，\*\*不抄进 `content`\*\*；/gu,
    '- **群里不用再发交付消息**：群消息只作聊天说明，不靠它推进或留痕，不要重复交一遍；'
  )
  out = out.replace(
    /- \*\*群里那条\*\*（带首行标记＋「已交：…」）是给人看的，\*\*另写\*\*，不抄进 `content`；/gu,
    '- **群里如需说明**可发简短一句（不带标记、不靠它推进或留痕），不抄进 `content`；'
  )
  out = out.replace(/\*\*不带\*\*首行标记 `【正文】`/gu, '**不带** `【正文】` 这类标记')
  out = out.replace(
    /\*\*回落还在，但那是兜底\*\*：没调工具、群里又有标记时，系统才按标记认那一棒；\*\*主路径必须先调工具\*\*。/gu,
    '**本棒只认显式提交**：没调 `submit_delivery` 时群里说什么都不填槽、不推进、不叫下一棒；**主路径必须先调工具**。'
  )
  out = out.replace(/、没带首行标记/gu, '')
  out = out.replace(
    /四步里少哪一步，这一棒就等于没交。/gu,
    '没调 `submit_delivery`（或没拿到 `ok`），这一棒就等于没交；群里那句说明不作数。'
  )
  out = out.replace(
    /- \*\*没有标记的发言不落步\*\*：[^\n]*(?:\n|$)/gu,
    '- **没调 `submit_delivery` 的发言不落步**：群里多聊几轮**不影响任何一棒**，那些消息只当群聊记录；本棒推进、留痕与叫下一棒只认显式 `submit_delivery`。\n'
  )
  out = out.replace(/\*\*按标记认步，不按步号\*\*/gu, '**按步名认步，不按步号**')
  out = out.replace(
    /- \*\*交付要有据\*\*：台账记「谁交的、什么时候、哪一轮、内容指纹」；群里那条消息是给人看的凭据。/gu,
    '- **交付要有据**：台账记「谁交的、什么时候、哪一轮、内容指纹」；以 `submit_delivery` 回执与记录为准，群消息只作聊天。'
  )
  out = out.replace(
    /^> 工作流会从群里抄留痕：[^\n]*$/mu,
    '> 交付内容写进 `submit_delivery` 的 `content`；下面的格式建议照写（不是内容门禁）。群里如需说明可发简短一句，不带标记、不靠它推进或留痕。'
  )
  out = out.replace(
    /^## 群内交付行（建议格式，不是交付条件）$/mu,
    '## 交付内容格式（建议，不是内容门禁）'
  )
  out = out.replace(
    /^> 审稿结论是\*\*发不发的那一道\*\*[^\n]*$/mu,
    '> 审稿结论写进 `submit_delivery` 的 `content`（必写，只有三个值：过 / 不过 / 读不到）；其余留痕是建议格式。群里如需说明可发简短一句，不带标记、不靠它推进或留痕。'
  )
  out = out.replace(
    /^## 群内交付行（结论必写；留痕是建议格式）$/mu,
    '## 结论与交付格式（必写的是结论）'
  )
  out = out.replace(
    /- \*\*交的是自己那份数据，不是一句「已交」\*\*：[^\n]*(?:\n|$)/gu,
    '- **交的是自己那份数据，不是一句「已交」**：三条候选原句就是交付物，写进 `submit_delivery` 的 `content`（三条各一行）；只写「已交」「已完成」不算交（规范 §12.3）。\n'
  )
  out = out.replace(
    /- \*\*交的是自己那份结论，不是一句「已交」\*\*：[^\n]*(?:\n|$)/gu,
    '- **交的是自己那份结论，不是一句「已交」**：`结论：过／不过：改第几处` 本身就是交付物，写进 `submit_delivery` 的 `content`；只写「已交」「审完了」不算交（规范 §12.3）。\n'
  )
  out = out.replace(/、群消息另写（交付物与交付话术分开）/gu, '（交付物与交付话术分开；群消息只作简短说明，不作推进凭据）')
  out = out.replace(
    /写进回执或群里那条，不进正文/gu,
    '写进回执（群里如需说明发简短一句），不进正文'
  )
  out = out.replace(
    /把它原样带进群里交给巳蛇，下游只读这份包/gu,
    '把它原样放进本棒交付，平台交接会把这份包带给下一棒，下游只读这份包'
  )
  out = out.replace(
    /`capabilities\/we-media\/agents\/writerStyles\.ts` 的 `POST_WRITER_ID_BY_STYLE`/gu,
    '能力包 writerStyles 的 `POST_WRITER_ID_BY_STYLE`'
  )
  out = out.replace(/，请 <下一棒的完整名> <要什么>/gu, '')
  out = out.replace(/，请 <下一棒完整名> <做什么>/gu, '')
  out = out.replace(/，请 <写手完整名> 改第几处/gu, '')
  out = out.replace(/、没叫下一棒/gu, '')
  for (const forbidden of [
    '交完就交棒', '调 `delegate_work` 填下一棒', '用 `delegate_work` 把下一棒',
    '@同一个完整名', '请 <下一棒的完整名>', '首行标记', '群内交付行', '按固定开头写的那一段才抄得到',
    '交接另起一句', '没有标记的发言不落步', '先 read', 'read 一次'
  ]) {
    const at = out.indexOf(forbidden)
    if (at >= 0) throw new Error(`legacy dispatch wording remained: ${forbidden} @ ${out.slice(Math.max(0, at - 80), at + 120)}`)
  }
  return out
}

function stepGroups(src: SourceReader, stepIndex: number): readonly Group[] {
  const g = (label: string, text: string): Group => ({ label, text })
  switch (stepIndex) {
    case 0:
      return [
        g('gate-judge', src.section(GATE, '你自己判，不套固定门槛')),
        g('gate-score', src.section(GATE, '评分表与「最合适」')),
        g('gate-duplicate', src.section(GATE, '同题三层')),
        g('gate-boundary', src.section(GATE, '边界')),
        g('review-gated-initial', src.section(REVIEW, '初判那一棒：先看开场有没有「巳蛇初读结论」')),
        g('review-initial-time', src.section(REVIEW, '初判之前，先算时效'))
      ]
    case 1:
      return [g('material', whole(src, MATERIAL))]
    case 2:
      return [
        g('write-viewpoint', src.section(WRITE, '观点评论：一只写手、六段骨架')),
        g('playbook-when', src.section(PLAYBOOK, '1. 什么时候写它')),
        g('playbook-reader', src.section(PLAYBOOK, '2. 读者与身份')),
        g('playbook-material', src.section(PLAYBOOK, '3. 素材从哪拿')),
        g('playbook-before', src.section(PLAYBOOK, '4. 动笔前四件事')),
        g('playbook-skeleton', src.section(PLAYBOOK, '5. 六段骨架')),
        g('plain-speech', whole(src, PLAIN))
      ]
    case 3:
      return [g('angle', whole(src, ANGLE))]
    case 4:
      return [
        g('write-ch1-1', src.section(WRITE, '体裁：只有一个')),
        g('write-ch1-2', src.section(WRITE, '什么时候用 / 不该用')),
        g('write-ch1-3', src.section(WRITE, '目标：赚曝光量')),
        g('write-ch1-4', src.section(WRITE, '这个号提供什么价值')),
        g('write-ch1-5', src.section(WRITE, '读者与身份取自同一条答案')),
        g('write-ch1-6', src.section(WRITE, '先判传导')),
        g('write-ch1-7', src.section(WRITE, '写手不造判断')),
        g('write-ch1-8', src.section(WRITE, '素材只是原料')),
        g('write-ch1-9', src.section(WRITE, 'R133 编辑只给')),
        g('write-ch1-10', src.section(WRITE, '写之前五问')),
        g('write-ch1-11', src.section(WRITE, '素材确认状态与博主帖引用')),
        g('write-ch1-12', src.section(WRITE, '动笔前先做三样分析')),
        g('write-ch1-13', src.section(WRITE, '动笔前先定：站在谁的位置说')),
        g('playbook-before', src.section(PLAYBOOK, '4. 动笔前四件事')),
        g('playbook-pain', src.section(PLAYBOOK, '5.8.1 动笔前先做三样分析'))
      ]
    case 5:
      return [
        g('write-skeleton-upper', src.between(WRITE, '### 六段骨架：标题／事实／为什么／观点／预判／结尾一句', '  **R132 先定一张卡，再按六步写**：')),
        g('write-outline', src.between(WRITE, '  **R132 先定一张卡，再按六步写**：', '### 观点评论：一只写手、六段骨架'))
      ]
    case 6:
      return [
        g('write-ch0', src.between(WRITE, '## 第 0 章 开工前要读的三份', '## 第 1 章 动笔前')),
        g('write-skeleton-upper', src.between(WRITE, '### 六段骨架：标题／事实／为什么／观点／预判／结尾一句', '  **R132 先定一张卡，再按六步写**：')),
        g('write-viewpoint', src.section(WRITE, '观点评论：一只写手、六段骨架')),
        g('write-emotion', src.section(WRITE, '情绪清单')),
        g('write-recent', src.section(WRITE, '写稿前看群开场「最近已发」块')),
        g('write-length', src.section(WRITE, '篇幅由判断决定')),
        g('write-numbers', src.section(WRITE, '数字回落')),
        g('write-conditions', src.section(WRITE, '判断与条件')),
        g('write-rhythm', src.section(WRITE, '结构与节奏')),
        g('write-identity', src.section(WRITE, '身份与视角')),
        g('write-identity-read', src.section(WRITE, '身份要读得出来')),
        g('write-persona', src.section(WRITE, '写手的博主风格与口头禅')),
        g('write-hooks', src.section(WRITE, '钩子与可读性')),
        g('write-strike', src.section(WRITE, '怎么击穿')),
        g('write-ch3', src.between(WRITE, '## 第 3 章 怎么收', '## 第 4 章 交稿前自查')),
        g('write-ch4', src.between(WRITE, '## 第 4 章 交稿前自查', '## 第 5 章 怎么交')),
        g('write-resubmit', src.section(WRITE, '重交正文')),
        g('write-selfview', src.section(WRITE, '自拟观点与反共识')),
        g('write-review-interface', src.section(WRITE, '与审稿的接口')),
        g('playbook-ending', src.section(PLAYBOOK, '5.5 结尾怎么写')),
        g('playbook-example', src.section(PLAYBOOK, '5.7 正面范例')),
        g('playbook-pain', src.section(PLAYBOOK, '5.8 痛点击穿')),
        g('playbook-acceptance', src.section(PLAYBOOK, '5.9 验收')),
        g('playbook-emotions', src.section(PLAYBOOK, '5.10 每种情绪怎么写')),
        g('playbook-length', src.section(PLAYBOOK, '6. 篇幅怎么定')),
        g('playbook-tone', src.section(PLAYBOOK, '8. 语气')),
        g('playbook-checklist', src.section(PLAYBOOK, '9. 一页检查单')),
        g('playbook-codes', src.section(PLAYBOOK, '10. 终审对错码与写手自查')),
        g('plain-speech', whole(src, PLAIN)),
        // §9.47.3：标题并入正文棒同次交；标题规则与正文规则一起给写手（不再有独立标题棒）。
        g('write-title', src.section(WRITE, '标题：谁 + 做了什么 + 代价/冲突')),
        g('write-emotion', src.section(WRITE, '情绪清单')),
        g('write-recent', src.section(WRITE, '写稿前看群开场「最近已发」块')),
        g('write-viewpoint', src.section(WRITE, '观点评论：一只写手、六段骨架')),
        g('playbook-title-check', src.section(PLAYBOOK, '5.6 标题怎么写')),
        g('playbook-title', src.section(PLAYBOOK, '7. 标题')),
        g('playbook-example', src.section(PLAYBOOK, '5.7 正面范例')),
        g('playbook-tone', src.section(PLAYBOOK, '8. 语气')),
        g('playbook-checklist', src.section(PLAYBOOK, '9. 一页检查单'))
      ]
    case 7:
      return [
        g('review-goal', src.section(REVIEW, '目标')),
        g('review-only-correctness', src.section(REVIEW, '审正文只审对错')),
        g('review-eight-checks', src.section(REVIEW, '审稿的八条检查')),
        g('review-material', src.section(REVIEW, '素材以《梳理素材》那份为准')),
        g('review-finish', src.section(REVIEW, '稿定稿 → 收成稿 → 上报')),
        g('review-cannot', src.section(REVIEW, '不能做什么')),
        g('review-delivery-line', src.section(REVIEW, '群内交付行（结论必写；留痕是建议格式）')),
        g('review-shape', src.section(REVIEW, '输出形态'))
      ]
    default:
      throw new Error(`unknown postgen step: ${String(stepIndex)}`)
  }
}

function stepHeader(stepIndex: number): string {
  const rule = POSTGEN_STEP_RULES.find((entry) => entry.index === stepIndex)
  if (rule === undefined) throw new Error(`postgen step rule missing: ${String(stepIndex)}`)
  return [
    '# 生成帖子本棒规则（' + rule.stepName + '）',
    '',
    '> 本文件由 `scripts/generate-postgen-step-rules.mts` 从既有技能唯一内容源生成；请勿手改。',
    rule.coreRef === undefined
      ? '> 本棒规则全文由平台随开场/交接消息直接给出；直接执行，不要 read 规则/核心文件、不要 find/ls/grep 找规则、不要在本单里用 skill 读 publish-write / publish-playbook / publish-review 全文。'
      : '> 本棒规则全文与常驻核心全文由平台随开场/交接消息直接给出；直接执行，不要 read 规则/核心文件、不要 find/ls/grep 找规则、不要在本单里用 skill 读 publish-write / publish-playbook / publish-review 全文。',
    '',
    '本棒只处理这一棒：交接包/原文包/sourcePack 已给的不再调工具重取，同轮独立只读一次并行发出，每棒只调一次 submit_delivery。',
    '交完停，下一棒由平台叫醒；不要用 `delegate_work` 派下一棒、不要 `@` 下一位。',
    ''
  ].join('\n')
}

function stepLimit(stepIndex: number): number {
  return stepIndex === 7 ? FINAL_REVIEW_LIMIT : WRITER_LIMIT
}

function renderStep(stepIndex: number, groups: readonly Group[]): Readonly<Record<string, string>> {
  const header = stepHeader(stepIndex)
  const limit = stepLimit(stepIndex)
  const rule = POSTGEN_STEP_RULES.find((entry) => entry.index === stepIndex)!
  const stepDir = rule.rulesRef.slice(0, rule.rulesRef.lastIndexOf('/'))
  const body = groups.map((group) => {
    try {
      return rewritePlatformWakeWording(group.text.trim())
    } catch (error) {
      throw new Error(`step ${String(stepIndex)} group ${group.label}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }).join('\n\n')
  const single = `${header}\n${body}\n`
  if (Buffer.byteLength(single, 'utf8') <= limit) return { [rule.rulesRef]: single }
  const parts: Array<{ file: string; text: string }> = []
  const partHeader = `# 生成帖子本棒规则（${rule.stepName} · 分段）\n\n> 本文件由 \`scripts/generate-postgen-step-rules.mts\` 生成；请勿手改。\n\n`
  let current: Group[] = []
  let currentSize = Buffer.byteLength(partHeader, 'utf8')
  const flush = (): void => {
    if (current.length === 0) return
    const number = String(parts.length + 1).padStart(2, '0')
    parts.push({
      file: `${stepDir}/${number}-part.md`,
    text: `${partHeader}${current.map((group) => rewritePlatformWakeWording(group.text.trim())).join('\n\n')}\n`
    })
    current = []
    currentSize = Buffer.byteLength(partHeader, 'utf8')
  }
  for (const group of groups) {
    const size = Buffer.byteLength(group.text.trim(), 'utf8') + 2
    if (current.length > 0 && currentSize + size > limit) flush()
    current.push(group)
    currentSize += size
  }
  flush()
  for (const part of parts) {
    if (Buffer.byteLength(part.text, 'utf8') > limit) {
      throw new Error(`${part.file} exceeds ${String(limit)} bytes`)
    }
  }
  const index = [
    header,
    '本棒规则较多，按小节分份完整随平台交接消息给出（不需要读取文件）。',
    ''
  ].join('\n')
  if (Buffer.byteLength(index, 'utf8') > limit) throw new Error(`${rule.rulesRef} index exceeds limit`)
  const out: Record<string, string> = { [rule.rulesRef]: index }
  for (const part of parts) out[part.file] = part.text
  return out
}

export function renderPostgenStepRules(repoRoot: string): Readonly<Record<string, string>> {
  const src = sourceReader(repoRoot)
  const out: Record<string, string> = {
    [POSTGEN_WRITER_CORE_REF]: writerCore(src),
    [POSTGEN_EDITOR_CORE_REF]: editorCore(src)
  }
  for (const rule of POSTGEN_STEP_RULES) {
    Object.assign(out, renderStep(rule.index, stepGroups(src, rule.index)))
  }
  const sorted: Record<string, string> = {}
  for (const key of Object.keys(out).sort()) sorted[key] = out[key]!
  return sorted
}

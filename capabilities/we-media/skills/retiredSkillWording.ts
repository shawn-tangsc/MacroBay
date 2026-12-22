/**
 * 「旧口径 → 新规则」对照表（用户 2026-12-11 定，Chief 三条约束）。
 *
 * **它卡的是我们自己的文档不打架，不是卡 AI 输出。** 只在用例里扫发帖四本 SKILL.md 的正文（write／angle／review／playbook），
 * 不扫设计稿、不扫历史记录、不扫提交说明——设计稿的变更记录必须能引用旧句，扫它一定误伤。
 *
 * 每条必须**四样俱全**，缺一样就是一条看不懂为什么红的守卫（下一个人只会 SKIP_PRE_COMMIT 了事）：
 * 1. `oldText`  旧句原文（**整句**，不按关键词——「不许写『仅供参考』」这类禁止式引用必须仍然合法）；
 * 2. `retiredAt` 作废日期；
 * 3. `replacedBy` 被哪条取代（规则号或小节名）；
 * 4. `why` 一句理由（为什么这两句不能再并存）。
 *
 * **怎么加一条**：改规则的同一笔往这里登记；表里有、技能里又出现 → 用例红，报错直接说
 * 「第 X 行这句已被 R119 取代」。
 *
 * **怎么删一条**（翻案说明）：只有当**新规则本身被推翻**时才删；删的时候在提交说明里写清
 * 「哪条新规则被推翻、谁推翻的」，不许为了让红变绿直接删——那等于把守卫关掉。
 */

export type RetiredSkillWording = Readonly<{
  /** 哪份技能正文（目录名，不含 `-skill-vN`）。 */
  file: 'publish-write' | 'publish-angle' | 'publish-review' | 'publish-playbook'
  /** 已被作废的**原句**（整句匹配）。 */
  oldText: string
  /** 作废日期（YYYY-MM-DD）。 */
  retiredAt: string
  /** 被哪条取代。 */
  replacedBy: string
  /** 一句理由。 */
  why: string
}>

export const RETIRED_SKILL_WORDING: readonly RetiredSkillWording[] = Object.freeze([
  {
    file: 'publish-write',
    oldText: 'R26 不用表情、不堆话题标签、不写导流句；',
    retiredAt: '2026-12-10',
    replacedBy: 'R26（新）＋R119＋R120',
    why: '表情与话题标签已放开到 3–6 个，旧句写死「不用、不堆」，与新规则正面打架。'
  },
  {
    file: 'publish-write',
    oldText: 'Q1 只交正文',
    retiredAt: '2026-12-10',
    replacedBy: '交付形状：一次问完',
    why: '派单改成一次问完，没有第二问；旧的「Q1／Q2」两轮说法会让人等第二问。'
  },
  {
    file: 'publish-write',
    oldText: 'Q2 只交判断过程',
    retiredAt: '2026-12-10',
    replacedBy: '交付形状：一次问完',
    why: '同上：过程那一问不再分 Q2 编号，旧编号已不存在。'
  },
  {
    file: 'publish-write',
    oldText: '出稿闸',
    retiredAt: '2026-12-10',
    replacedBy: '交付形状：一次问完',
    why: '「先答能、再问第二问」的出稿闸已撤，改成一次问答；留着这个词会让人去找不存在的闸。'
  },
  {
    file: 'publish-write',
    oldText: '只能回一个',
    retiredAt: '2026-12-10',
    replacedBy: '交付形状：一次问完',
    why: '白名单闸的问法已删，旧约束「只能回一个」随闸一起作废。'
  },
  {
    file: 'publish-write',
    oldText: '两种写法',
    retiredAt: '2026-12-11',
    replacedBy: 'R104／R107（三种写法）',
    why: '第一人称从两种扩成三种（多了「读者本人给的真实经历」），旧「两种」会漏掉读者实盘那一条。'
  },
  {
    file: 'publish-write',
    oldText: '驳回时不写成稿',
    retiredAt: '2026-12-10',
    replacedBy: '交付形状：一次问完（出不了就回一行「不能：原因」）',
    why: '驳回写法已换成「不能：原因」一行，旧句是闸版时期的措辞。'
  },
  {
    file: 'publish-write',
    oldText: '不许交半稿、不许把过程当正文',
    retiredAt: '2026-12-10',
    replacedBy: '交付形状：一次问完（也不许交半稿）',
    why: '同一件事的旧表述，现文案已并入一次问完那一节。'
  },
  {
    file: 'publish-write',
    oldText: '驳回后不再答一遍过程',
    retiredAt: '2026-12-10',
    replacedBy: '交付形状：一次问完（驳回的单不会再问这一轮）',
    why: '同一条约束的新说法，旧句不再出现在正文里。'
  },
  {
    file: 'publish-write',
    oldText: '开头两句内给结果或冲突',
    retiredAt: '2026-12-11',
    replacedBy: 'R121（标题给结论、首句给具体事）',
    why: '开头分工改成「标题给结论、首句给具体事」，旧句会让首句去复述标题。'
  },
  {
    file: 'publish-write',
    oldText: '版面是写法档位，不是角色',
    retiredAt: '2026-12-11',
    replacedBy: '三套版面与五只专职写手（08）',
    why: '白鳞／青鳞／墨鳞／金鳞已做成四个真 bot（一帖一群的群成员必须是 bot）；「档位不是角色」这句会把它们说回写法参数。'
  },
  {
    file: 'publish-write',
    oldText: 'R1–R120',
    retiredAt: '2026-12-11',
    replacedBy: 'R1–R124',
    why: '范围句必须等于当前最大 R 号，旧范围会让人以为后面四条不存在。'
  },
  {
    file: 'publish-write',
    oldText: '每条帖子**至少一句第一人称的处境句**',
    retiredAt: '2026-12-15',
    replacedBy: 'R95／R99（身份用第三人称处境或对读者说「你」）',
    why: '用户 2026-12-15：「以后这种『我就是xxx的』不能说，很蠢」——硬的「至少一句第一人称」逼模型自己编一个持仓身份。'
  },
  {
    file: 'publish-write',
    oldText: '我手里那批 2017 年的老地址',
    retiredAt: '2026-12-15',
    replacedBy: 'R95（第三人称处境：「做市商手里压着一批…」）',
    why: '这句第一人称范例正是「我手里压着一批…」的来源，留着就会被照抄成冒充持仓。'
  },
  {
    file: 'publish-write',
    oldText: '第一人称只有三种写法',
    retiredAt: '2026-12-15',
    replacedBy: 'R107（第一人称只剩读者本人给的真实经历，其余用第三人称或「你」）',
    why: '可核的量与推演句不再挂在第一人称上；旧「三种」会让人以为「我手里压着…」也算合法写法。'
  },
  {
    file: 'publish-playbook',
    oldText: '身份句：**至少一句第一人称处境**',
    retiredAt: '2026-12-15',
    replacedBy: '第 2 节（一句第三人称处境或对读者说的「你」）',
    why: '与 publish-write R95 同一条硬要求，撤掉时必须两本一起撤，只改一本会留下第二个出处。'
  }
])

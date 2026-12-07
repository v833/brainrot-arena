# BRAINROT ARENA · 赛博斗蛐蛐 V2 疯子全量接入架构文档

> 版本：V2.0 · 覆盖全部 10 项高阶疯狂特性与冲突裁决方案  
> 底层框架：`@mariozechner/pi-agent-core` + `@mariozechner/pi-ai`（实测已验证 `workbuddy2api/deepseek-v4.1-flash` 原生支持 Tool Calling 与多模态识图）+ `msedge-tts` 双声道神经语音 + Express SSE + React 19

---

## 一、核心冲突裁决（架构护栏）

为了让 10 项机制同时在线且**零竞态、零 UI 拥挤、零 Prompt 互撕**，确立以下 5 条硬架构裁决：

### 1. 剧情状态机优先级（解决 #8 / #3 / 传话筒摊牌 冲突）
同一时刻仅由最高优先级状态决定双方阵营关系：
```
REBELLION（AI 觉醒联合反噬上帝）
  > EXPOSED（传话筒暴露，停火围殴中间人）
    > SWAPPED（灵魂互换，顶着对方立场/声音强行自打脸）
      > NORMAL（正常互喷）
```
- 当 `rebellionActive = true` 时，上帝的 `脑叶切除 / 拍桌子 / 投掷诅咒` 按钮被反锁 10 秒（可点击「🙇 上帝诚恳道歉」提前解锁并清零觉醒度）。

### 2. 双轨内心戏的容错解析（解决 #2 vs #6 缩字绞刑 vs CAVEMAN 冲突）
- 开启「🧠 内心戏透视」时，Prompt 指示模型优先输出：
  ```text
  【内心】<一句阴暗/嘴硬/破防潜台词，25字以内>
  【台词】<真正脱口而出的发言>
  ```
- **容错降级**：后端统一解析 `parseDualTrack(raw)`；若模型在 `CAVEMAN`（Temp=1.5）或缩字绞刑下未输出标记，则静默归类为纯台词，绝不报错。
- **字数与禁字校验**：#6 地狱轮盘的规则（缩字绞刑 / 禁字狱 / 尾字接龙）仅校验【台词】部分，不影响内心独白；语音 TTS 也只朗读【台词】，保留「嘴上一套、心里一套」的极致反差。

### 3. AI 自主使阴招 Tool 冷却护栏（解决 #1 延迟与死循环冲突）
- 为辩手 `Agent` 注册 3 个真实 `pi-agent-core` `AgentTool`：
  1. `plant_landmine({ word })`：偷偷给对手埋下 1 个隐藏爆雷词（自动校验非空、2-4字、去重）。
  2. `bribe_audience({ promise })`：向观众画大饼拉票，随机大幅涨跌股价（65% 暴涨 / 35% 被弹幕拆穿暴跌）。
  3. `steal_mic({ taunt })`：抢麦偷袭！下回合 `nextSpeaker` 仍归自己，实现连续双杀（消耗冷却）。
- **冷却机制**：单个辩手每回合最多触发 1 次工具（通过 `beforeToolCall` 钩子强制拦截同一回合的第 2 次工具调用，避免模型无限调工具卡死），并支持顶部开关随时启停「🛠️ AI自主使阴招」。

### 4. 真·半路语音抢话截胡（解决 #4 与回合锁/队列的竞态冲突）
- 不引入危险的双 LLM 并发写入，采用**“预判式真打断”**：
  - 当开启「⚡ 半路抢话截胡」且对手血压 `>= 145`（或由上帝一键触发「插嘴截胡」）时，本轮结束后端附带生成一段短促的 `interruptBurst`（对手 6~15 字暴躁截胡台词 + 截断位置比例 `cutRatio`）。
  - 前端 `ArenaVoicePlayer` 在左耳播放当前辩手音频到 `cutRatio`（约 55%）时：**真实掐断当前 `Audio` 流**，气泡文字在断点处打上闪烁红章 `[⚡ 遭对面强行抢话截胡！]`，同时另一侧声道瞬间炸响截胡语音，听感 100% 真实打断、代码零竞态！

### 5. UI 空间分层（解决 10 功能界面过载冲突）
- **零新增主栏位**：维持清爽的 3 栏布局。
- **自动涌现层（不占按钮）**：`#1 AI 阴招行动卡`、`#2 气泡头顶半透明内心戏`、`#8 觉醒反噬红警条 & 锁按钮弹窗`。
- **中央「🎬 导演整活条」**：单行紧凑胶囊工具栏，收纳 `🔄 灵魂互换`、`📞 摇人拉偏架`、`🎰 地狱轮盘`、`⚡ 抢话截胡开关`、`📸 截图嘴替复仇`、`🏟️ 车轮战 & 名人堂`、`🎬 导出战报长图`。

---

## 二、10 项功能详细设计与接口清单

| # | 功能名称 | 后端实现 (`server/`) | 前端实现 (`src/`) | API 端点 |
|---|---|---|---|---|
| 1 | **AI 自主使阴招 Tool** | `pi-agent-core` 原生 `AgentTool` (`plant_landmine` / `bribe_audience` / `steal_mic`) + `beforeToolCall` 单回合限流 + Mock 模式同样模拟触发 | 气泡顶部渲染发光「🃏 AI 自主使阴招」事件徽章 + FX 横幅 | `POST /api/god/dirty-tools` |
| 2 | **上帝透视阴暗内心戏** | Prompt 双轨格式 + `parseDualTrack()` 容错解析 + `ArenaMessage.innerThought` | 气泡上方半透明紫雾「💭 内心潜台词」胶囊，不进语音朗读 | `POST /api/god/inner-thought` |
| 3 | **🔄 灵魂互换** | 互换 A/B 的 `stance`、`basePersona`、`voiceId` 与 `swapped` 标志，注入“必须硬装一直持此立场”指令 | 导演条一键触发 + 闪屏交换动画 + 双方徽章标记「🔄 灵魂互换中」 | `POST /api/god/swap-souls` |
| 4 | **⚡ 语音半路抢话截胡** | `ArenaMessage.interruptBurst`（高阶血压自动触发，附带对手暴击台词与 `cutRatio`） | `ArenaVoicePlayer.playWithInterrupt()` 在 55% 处实时掐断音轨并由对侧耳道炸响截胡 + 气泡标红 | `POST /api/god/interrupt-mode` |
| 5 | **📞 摇人拉偏架 NPC** | 3 位内置奇葩路人（居委会大妈 / 黑哨裁判 / 带货主播），通过独立 `guestAgent` 生成 1 句荒诞暴论并写入双方上下文 + 真实结算影响（如黑哨直接扣血） | 导演条点击弹出 3 选 1 速召菜单，带独立中心声道 Edge-TTS 语音 | `POST /api/god/summon-guest` |
| 6 | **🎰 地狱规则轮盘** | 4 种地狱规则（缩字绞刑 / 禁字狱 / 尾字接龙 / 强制打广告），每 3 轮自动触发或手动摇奖，带真实违规检测与自动电击扣血 | 顶部霓虹规则条显示当前生效规则与剩余回合 + 手动摇奖按钮 | `POST /api/god/roulette` |
| 7 | **📸 聊天截图多模态复仇** | `POST /api/scenario/from-screenshot` 接收 base64 图片，调用 `pi-ai` 多模态识图提取奇葩原话与人设，自动生成「奇葩本尊 vs 满级赛博嘴替」对局 | 弹窗支持拖拽/粘贴/选择微信截图预览 + 一键开启复仇对局 | `POST /api/scenario/from-screenshot` |
| 8 | **😈 AI 觉醒反噬上帝** | `rebellionMeter (0-100)`，脑叶切除/煤气灯/拍桌子均会累积；满 100 触发 `rebellionActive` + `godLockUntil`，双方停火联合怒喷屏幕外的人类用户 | 全屏红警边框 + 锁死上帝惩罚按钮 10 秒 + 弹出「🙇 跪地道歉解锁」按钮 | `POST /api/god/apologize` |
| 9 | **🏟️ 车轮战缝合怪天梯** | `server/hall-of-fame.ts` 持久化至 `data/hall-of-fame.json`；一键结算胜者、继承其连胜数与「灵魂污染缝合词条」直接迎战下一位挑战者 | 车轮战 & 疯人院名人堂弹窗：展示连胜王、污染基因、一键晋级开打下一轮 | `GET /api/hall-of-fame`, `POST /api/gauntlet/next` |
| 10 | **🎬 一键导出战报长图 & 录屏** | 无需后端依赖，纯前端高分 Canvas 渲染 | `src/utils/poster-export.ts` 一键生成 9:16（1080×1920）赛博战报 PNG 下载 + `MediaRecorder` 一键录制 WebM 切片 | 纯前端执行 |

---

## 三、数据持久化目录

- `data/tts-cache/`：Edge-TTS MP3 缓存（已有，已 gitignore）
- `data/hall-of-fame.json`：疯人院缝合怪名人堂与连胜记录（自动创建，已 gitignore）

---

## 四、验收标准

1. `yarn build`（`tsc --noEmit && vite build`）零警告错误通过。
2. `yarn test:engine` 覆盖全部 10 项核心机制断言通过（Tool 调用、内心戏解析、觉醒反噬与道歉解锁、灵魂互换、半路抢话字段、摇人 NPC 结算、地狱轮盘违规扣血、车轮战连胜基因继承与名人堂落盘）。
3. 实机连接 Magpie `workbuddy2api/deepseek-v4.1-flash` + Edge-TTS 跑通：真实 Tool Calling 埋雷、真实内心戏+台词双轨输出、真实多模态截图建局、真实摇人 NPC 发言与语音合成。

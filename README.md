# 2.5Dmaze · 迷宫寻宝博弈

一个迷宫寻宝博弈游戏（地图 16×16 到 128×128 五档）：4 只呆萌卡通小机器人从迷宫四角出发，抢五色宝石（红黄绿蓝紫，成套加分）、开宝箱赌分数或体力，在体力耗尽前找到属于自己的出口。**核心特色是让玩家用 AI 来玩**：自己写脚本，或者把任务书交给自己的 agent（WorkBuddy / Codex / Claude Code 等）写脚本——人和 agent 用同一套编程接口、同一份信息；也可以接入自己的大模型，写下博弈思路并决定 AI 该多听自己的。手打、脚本、大模型、电脑可以同场对战。

**45° 仿 3D 俯视 · art deco 低饱和马卡龙配色 · 回合制同步步进 · 客户端（Web / H5 / 桌面）+ 游戏服务器（记录对战数据；AI 费用谁用谁付）**

> 服务器按 `docs/06-多端与服务器架构.md` 分期建设：**S0 已完成**（游客账号、对局上传 + 服务器重放校验、离线补传、我的战绩）；下一步 M1（玩家思路 + 自主度 + 自带模型经服务器中转）。

---

## 当前状态

**浏览器可玩版：自己手打 / 编写 Agent 脚本（统一编程接口 v2）/ 接入大模型三种玩法；对手可选模拟大模型 / 本地代理大模型 / 启发式 / 脚本，任意混排同场。打完的每一局都会上传到游戏服务器，用同一个内核逐回合重放校验。** 规格见 `docs/SPEC.md`，脚本接口见 `docs/07-脚本编程接口.md`。

| 阶段 | 状态 |
|---|---|
| P0.5 玩法确认 / P1 设计文档（00–04） | ✅（已冻结为参考依据） |
| 阶段 0 · 规格收敛 `SPEC.md` | ✅ SPEC-0.1 |
| 阶段 1 · 确定性内核（Node：生成/规则/仲裁/计分/启发式 AI/回放 + `node --test`）+ 新内核仿真重出基线 | ✅ 基线见 SPEC 附录 B |
| 阶段 2 · 灰盒可玩（浏览器：等距渲染/HUD/输入/倍速/记录） | ✅ 可玩；人工试玩清单（04 §10）与 O6/O7 A/B 待用户试玩 |
| 阶段 3 · LLM 代理与玩家托管 | 🟡 规划 agent / 预算 / 降级 / 脚本沙箱 / 本地代理全通（mock + 假上游实测）；**等 HY4 凭证（O9）接真模型** |
| 阶段 4 · 平衡复核 + 灰盒闸门 → P2 美术 | ⏳ |
| 服务器 S0（06 §14）：游客账号 · 记录上传 + 重放校验 · 离线补传 · 我的战绩 · 同构 lint · 部署模板 | ✅ |
| 服务器与玩家 AI 代打后续（M1 → S1 → M2 → M3 → H5 → Electron 桌面壳） | 📝 设计稿：`docs/05`（v0.2）、`docs/06`（v0.2），待定问题 Q4–Q7、Q12、Q14、Q15 |

> 为什么先做灰盒：手感与穿模只能在"能玩的东西"上测。资产先行 = 手感问题必然发现得太晚。

### 开玩（Node ≥ 22.13，零依赖，无需 `npm install`）

```bash
npm run play          # 游戏服务器（开发模式）：http://127.0.0.1:5173/ ，数据在 .data/maze.db
node tools/serve.mjs  # 纯静态预览 http://127.0.0.1:8080/ （不连服务器，记录只存本机）
```

开局设置页里选：

| 你怎么玩 | 说明 |
|---|---|
| **自己手打** | 方向键 / WASD 每回合走一步，AI 等你（无超时）；Q E C Z 屏幕斜向，空格原地等，按住连走。两种方向映射可切（M 键） |
| **编写 Agent 脚本** | 统一编程接口 v2（`docs/07`）：可选 `init(ctx, api)` + `decide(obs, api)`，返回方向或 `{move, intent}`；模块变量整局保留。`ctx` 给整图、四个出生点 / 出口、规则；`obs` 附上一回合公开事件。`api.field / dist / shortestStep` 不限次数，`api.sim.step` 用真实规则推演一回合，`api.random` 可复现。预算：每回合 50 ms + 时间银行（≤5 s），超时沿意图兜底。带脚本库（导入 / 导出 .js）、试运行、**整局试跑**、**复制任务书**（交给你的 agent 写） |
| **接入大模型** | 填自己的模型 key（经游戏服务器中转），写下博弈思路、选自主度和思考档位（关 / 低 / 高，默认低）。大模型只负责「选目标」，引擎负责寻路与自保。游戏按 agent harness 管理它：每次决策带上博弈事实表（各对手到各宝物的步数、能否回家、`lead`）和本局到目前为止的决策与结局；它可以一次给出后续目标、放弃条件和留给自己的备忘；跨局经验由它赛后自己复盘、自己维护（可查看 / 编辑 / 清空）。结算卡有决策复盘时间线；设置页有提示词预览、**思路试跑 / A/B 对比**、思路库和给 agent 的「调思路」任务书 |
| **WorkBuddy 上场** | 把游戏作为 MCP 连接器接进 WorkBuddy：设置页生成令牌、复制配置和提示词，在 WorkBuddy 的任务会话里下棋（游戏停在决策点等它，不限时间）、让它复盘。对局在游戏服务器上托管、校验入库，战绩标为「WorkBuddy 上场」；用的是 WorkBuddy 自己的模型。设计见 05 §7.10（验证版） |

对手 AI-A/B/C 各自可选「模拟大模型 / 大模型（本地代理）/ 启发式 / 脚本」：脚本从脚本库选（内置参考实现、示例，或你 / 你的 agent 写的），和你同一套接口与规则。

**本机评测（给 agent 和人迭代脚本用）**：

```bash
npm run eval -- --script my-bot.js --size S --seeds 1-50 [--seat1 mock:bold] [--seat2 script:other.js] [--format json]
```

输出到达率 / 平均分 / 名次、与启发式基线的差、每回合耗时与按预算会超时的回合、异常与最差几局；同一脚本 + 种子结果可复现。设置页「整局试跑」是同一个评测。

**用你的大模型试跑思路（给 agent 和人迭代思路用）**：

```bash
# PowerShell：$env:MAZE_LLM_KEY='你的 TokenHub key'
MAZE_LLM_KEY=… npm run eval:llm -- --provider kimi --strategy my-strategy.txt --size XS --seeds 1-5 [--thinking low] [--b-strategy v2.txt] --yes
```

不加 `--yes` 只打印费用估算。输出到达率、均分、冠军率、白跑步数、每局损失最大的一次；A/B 按种子配对给出分差与标准误。陪练是三个「预判对手」脚本。设置页「思路试跑」是同一个引擎（经服务器中转）。

**视野**：2026-11-06 起对手位置全公开，只有意图不公开；旧规则只留给服务器校验旧记录。当时的对比实验 `npm run exp:vision` 结果见 SPEC 附录 C。

**决策时序**（规则版本 SPEC-0.3，2026-11-10）：大模型座位每到决策点，游戏停下等它；决定从下一回合起立即执行，并附带「上次决策以来」的逐回合轨迹。SPEC-0.2（+2 回合生效）的成绩已作废。详见 `docs/maze-treasure-decision-flow-redesign.md` §14。

**当前规则 SPEC-0.5**（2026-12-24）：体力是唯一实质时钟，`maxTurns=10000` 仅为防死循环的极大兜底（对齐 AI-Arena 原始引擎），等待动作的时间闸门改挂体力；宝箱固定 5 分、不给体力；目标被抢与刷新必问；大模型可以选择原地等待（`wait`）或走到出口附近等待（`home`）。SPEC-0.4 的成绩已作废。

快捷键：`1 2 3` 倍速 1/2/4× · `0` 跳过动画 · `P` 暂停 · `V` 音效开关 · `- =` 缩放（最小档为全图）· `F` 归位 · 拖拽平移 · `Enter` 观战时跳到结算 · `N` 新局 · `Esc` 设置。结算卡可校验严格回放、下载记录 JSONL，并显示本局记录的上传与服务器校验结果；开局设置页底部是「我的战绩」（最近 10 局）。

**对局记录**：第一次上传时自动领一个游客身份（令牌存在这个浏览器里）。每局结束就上传，服务器用同一个内核逐回合重放：结论是「校验通过 / 校验不一致（指出第几回合）/ 无法校验（规则版本不同）」。断网打完的局先存在本机（IndexedDB），联网后自动补传。服务器能证明「规则合法、结果确实由这串操作产生」，证明不了「操作出自谁」（06 §6.3）。

### 接真大模型（本地代理，密钥不进前端）

```bash
# 任何 OpenAI 兼容的 /chat/completions 端点均可（HY4 拿到凭证后同样填这三项）
LLM_BASE_URL=https://…/v1  LLM_API_KEY=sk-…  LLM_MODEL=…  npm run proxy     # 监听 127.0.0.1:8787
# 也可写 proxy/config.local.json：{"baseUrl":"…","apiKey":"…","model":"…"}（已在 .gitignore）
```

代理只放行 `http://127.0.0.1:*` / `http://localhost:*` 来源、请求体 ≤64 KB、日志打码密钥。代理不可达或连续 3 次 5xx/429 时，走代理的座位本局熔断为启发式（模拟大模型座位不受影响）。

### 常用命令

```bash
npm test                               # 确定性 lint + 同构 lint + 体积门禁（K11/K12/K14）+ 全部用例（node --test）
npm run server                         # 同 npm run play；环境变量见 server/main.mjs 文件头
node server/backup.mjs                 # SQLite 在线快照到 .data/backups（保留 14 份）
node tools/serve.mjs                   # 静态预览 http://127.0.0.1:8080/ · 内核俯视预览 /tools/preview/ · 美术样张 /tools/gallery/
node tools/size-budget.mjs             # 只跑体积门禁：从 index.html 沿 import 图统计真实加载的 JS + 图集
node tools/bench-maze.mjs --runs 1000  # 内核性能 K04（地图生成 P95 ≤ 20 ms）/ K05（BFS 平均 ≤ 1.5 ms）
node tools/art/build.mjs               # 美术管线：无头 Blender 渲染 4× 原图（.cache/art/raw，不入库）→ 打包 assets/atlas/pilot{,@2x}（地图内，首屏）+ env{,@2x}（场外布景，非首屏）
                                       #   --only 前缀1,前缀2 只重渲指定 sprite；--no-render 只重新打包；Blender 路径用环境变量 BLENDER 覆盖
node tools/art/pack.mjs                # 只重新打包（改了缩小/阴影后处理时用）
node tools/bench.mjs --n 1000          # 新内核平衡基线（4 个启发式 AI）；可加 --stamina --respawn --setBonus --gemsPerColor --maxTurns --json
node tools/calibrate.mjs               # 扫 thinKeep → 墙密度 / 校验通过率（换生成器后重标）
node tools/lint-determinism.mjs        # 只跑确定性门禁
node tools/lint-isomorphic.mjs         # 只跑同构门禁（共享代码不得引用 DOM / 浏览器 API / Node API）
```

### 部署到云主机（maze.aiquiz.games）

模板在 `deploy/`，按 Linux + systemd + Nginx 写（06 §12）：

```bash
# 1. 云主机装 Node ≥ 22.13；建用户与目录
useradd --system --home /srv/maze maze && mkdir -p /srv/maze /var/lib/maze /etc/maze && chown maze:maze /var/lib/maze
# 2. 代码放到 /srv/maze（git clone 或 rsync，无需 npm install）
# 3. 配置
cp deploy/maze.env.example /etc/maze/maze.env
cp deploy/maze.service deploy/maze-backup.service deploy/maze-backup.timer /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now maze maze-backup.timer
# 4. Nginx：deploy/nginx-maze.conf → /etc/nginx/conf.d/maze.conf，填证书路径；nginx -t && systemctl reload nginx
curl https://maze.aiquiz.games/healthz      # {"ok":true,"api":true,...}
```

- 服务器只监听 `127.0.0.1:5173`，HTTPS 由 Nginx 终结；`TRUST_PROXY=1` 让限频按真实客户端 IP 计。
- 备份每天 04:00 做到 `/var/lib/maze/backups`，**还需要再同步到云主机之外**（对象存储）。
- 上线前核对：云主机所属厂商与 ICP 备案接入商一致；网站底部展示备案号（06 §12.1）。

---

## 文档索引

| 文件 | 内容 |
|---|---|
| **`docs/SPEC.md`** | **实现规格，唯一依据。** 规则、生成、结算、AI、config 键表、待定项全在这里 |
| `docs/00-制作交付说明.md` | 冻结 · 参考。P1 汇编版与实测依据 |
| `docs/01-总设计案.md` | 冻结 · 参考。P1 规则推导与历次裁定（数值以 SPEC 为准） |
| `docs/02-技术方案.md` + `docs/02b-技术方案-增补.md` | 冻结 · 参考。渲染栈、迷宫生成、LLM 节流与降级、性能预算 |
| `docs/03-美术资产计划.md` | 冻结 · 参考。色板、图集规格、sprite 清单、灰盒最小集。**v1.5 节 = 3D 管线现行执行规则**（描边、地形变体、角色全状态、宝石 / 宝箱 / 出口 / 装饰、视口布局（地图铺满 + 四角 HUD + 场外台地土崖 / 林子 / 左上右上地标）、@2x 加载与 3.0 MB 体积） |
| `docs/04-验收判据.md` | 冻结 · 参考。断言素材库与坐标级场景（需按 SPEC §15 改写后使用） |
| **`docs/05-玩家AI代打设计.md`** | **「玩家用 AI 来玩」的设计稿**：接入玩家自带模型（模式 B，已实现）；玩家思路 + 自主 / 结合 / 严格三档；密钥处理、分期与验收。原模式 A（Agent 每个决策点交 JSON）已废止，改为 agent 写脚本（见 07） |
| **`docs/07-脚本编程接口.md`** | **统一编程接口 v2**（人和 agent 共用）：ctx / obs / 公开事件 / 对手可见范围、api（含 `sim.step` 规则推演）、计算预算与兜底、混合对局与记录、脚本库、`maze-eval` 评测、任务书 |
| **`docs/06-多端与服务器架构.md`** | **产品形态设计稿**：客户端（Web / H5 / 桌面）+ 服务器；同一确定性内核跑在客户端、服务器宿主、服务器校验三处；对战数据记录、AI 中转（谁用谁付）、账号、PvP 预留、接口、分期与验收 |
| `docs/修改要求记录.md` | 按日期时间批次记录的修改要求（原话、落地方式、涉及文件、验证、状态），便于追溯 |

---

## 旧仿真脚本（零第三方依赖 · 旧规则 · 仅作历史参考）

> ⚠ 这些是 P1 阶段的仿真，跑的是**旧规则**（10 颗宝石/同色去重、停留与僵持扣体力等），且存在两套互不一致的实现。输出数字**仅作历史参考**，不用于 SPEC 的结论；新规则的数字一律用 `tools/bench.mjs`（基于 `src/core`）。

`tools/` 下全部可复跑，用 Node 直接跑：

```bash
node tools/bench-match.mjs            # 完整对局四门禁：到达率 / 人均宝石 / 零收获 / 回合数
node tools/bench-events.mjs           # LLM 事件触发次数（边沿型 vs 状态型）
node tools/bench-keep.mjs             # 迷宫生成参数扫描：墙密度 / 路径长度 / 区间通过率
node tools/bench-keep-actors.mjs      # 同上，按 actor 拆分
node tools/sim/t2o.mjs 400            # 调用预算双池实测
```

> ⚠ 引用脚本输出的任何数字时，请带上口径四元组：**（出口方案, 宝石数, 竞争度, 目标墙密度）**。
> 同一件事在不同脚本/配置下会给出差 1.9 倍的数——本轮为此付出的代价不小，详见 `docs/00` 的"口径提醒"。

---

## 技术要点（一句话版）

- **渲染**：Canvas 2D 原生，零第三方依赖，地面分块 8×8 预烘焙，墙/角色按行序绘制保证遮挡
- **迷宫**：growing-tree + braid + 削墙，标定到**封边后墙密度 0.355 ± 0.008**；开局校验单连通、出生点不四面受阻、出口开口宽 1
- **规则**：体力只因成功位移消耗（不扣分原则）；计分 = 宝石数 + 5 × 成套数 + 宝箱分
- **LLM**：本地 Node 代理只监听 `127.0.0.1:8787`，Key 绝不进前端；每 N 回合重规划 + 事件触发，本地 BFS 执行单步移动；决策点上游戏停下等回复，计划从下一回合起执行（SPEC-0.3 零缓冲），回放只读记录
- **确定性**：`stateHash` 逐回合可校验；`Math.random` 只在 `rng.js`、`Date.now` 只在 `clock.js`
- **服务器**：`server/`，Node 内置 `node:http` + `node:sqlite`，零依赖；内核 / AI / 记录 / 调度器是浏览器与服务器共用的同一份代码（同构 lint 守门），上传的记录用它严格回放

---

## 待办中的硬阻塞

HY4 的 `baseURL`（含 `/v1`）、`model id`、鉴权头与前缀——只阻塞阶段 3 的真模型接入；代理已按 OpenAI 兼容格式就绪，拿到凭证即可填入。U7 后 HY4 是服务器中转里的一个服务商预设，费用由选用它的玩家自己出。

服务器：域名 `maze.aiquiz.games` + 自有云主机（起步 2 核 4 GB），部署模板见上文；第一次部署时确认云主机的地域与系统（`docs/06` Q18）。其余待定项见 `docs/SPEC.md` §16。

# AI 视频制作智能体

一个基于 Next.js 的 AI 视频创作工作台。输入一句主题或一段需求描述，系统会自动完成意图识别、大纲生成、分镜生成、旁白配音、字幕同步和预览导出。

> 提示：
> 本项目由 `MiniMax-M3` 模型辅助开发完成，当前定位为实验性开源项目，可能仍存在一些 Bug 或边界场景问题，欢迎体验、测试并反馈。

项目当前支持两种创作模式：

- `image`：文生图分镜，适合知识讲解、口播轮播类视频
- `html`：AI 生成 HTML/CSS/JS 动画分镜，适合科技演示、动态可视化、风格化表达

## 界面预览

### 首页

![首页预览](docs/images/homepage.png)

### 创作页

![创作页预览](docs/images/creation.png)

## 项目作用

这个项目主要解决“从想法到可播放视频草稿”的自动化问题，适合用来快速搭建 AI 视频生成 Demo、视频工作流原型或内部创作工具。

它内置了这些能力：

- 对话式创作入口，自动判断用户是在“生成大纲”还是“增删改某个分镜”
- 自动生成视频大纲，包含标题、旁白、分镜提示词
- 图片模式下自动生成分镜图、旁白音频和字幕
- HTML 模式下自动生成可播放的网页动画分镜
- 支持单个分镜重生成，不必整条视频推倒重来
- 支持长任务中断，已完成内容会保留
- 本地保存图片、音频等产物
- 浏览器内预览，并在本机直接渲染 MP4

## 更多完整功能

如果你希望体验更丰富、更完整、更稳定的 AI 动画与视频创作能力，欢迎访问 [SVG Animate](https://svganimate.ai)：

![SVG Animate 预览](docs/images/svganimate-preview.png)

相较于当前这个实验性仓库版本，`svganimate.ai` 提供了更完整的在线创作体验、更多可视化能力和更成熟的工作流。

## 内置三种风格

三种风格仅用于 `html` 动画模式：

- `科技博主（cyber-clean）`
  深色科技感、青色霓虹、卡片化信息布局，适合测评、拆解、科技分享
- `黑客风（terminal-matrix）`
  终端界面、Matrix 绿、ASCII 装饰、扫描线效果，适合技术演示和极客内容
- `暖色系（warm-story）`
  奶油米色、暖橘琥珀、衬线标题和大留白，适合人文、生活方式、故事表达

风格配置位于 [src/lib/styles/presets.ts](/Users/xuanyuan/Documents/AI-Program/minimax_test/M3/ai-video-test/src/lib/styles/presets.ts)。

## 技术栈

- `Next.js 14` + `React 18` + `TypeScript`
- `Prisma` + `MySQL 8`
- `Tailwind CSS`
- `OpenAI SDK`（对接 OpenAI 兼容接口）
- `Vitest`

## 接入 OpenMontage 本地工作台

工作台通过 `127.0.0.1:4750` 统一打开项目库、原 Backlot 制作看板和审片台。独立创作项目仍使用本仓库的 MySQL。双仓库的分支、目录和启动方式见 [OpenMontage 工作台接入指南](docs/openmontage-workbench.md)。

## 快速开始

### 1. 环境要求

- `Node.js 22+`
- `MySQL 8+`
- 可用的 OpenAI 兼容文本模型网关（本机模型也可）
- FFmpeg、FFprobe，以及运行工作台的机器上安装的 Google Chrome

如果你本地没有 MySQL，可以直接用仓库里的 Docker 配置：

```bash
docker-compose up -d
```

默认会启动一个名为 `ai-video-mysql` 的 MySQL 8 实例。

### 2. 安装依赖

```bash
npm ci
```

### 3. 配置环境变量

```bash
cp .env.example .env
```

按需修改 `.env`：

```env
DATABASE_URL="mysql://root:password@localhost:3306/ai_video"

AI_BASE_URL="https://your-openai-compatible-gateway/v1"
AI_API_KEY="sk-xxx"
AI_MODEL="gemini-3-flash-preview"

TTS_VOICE="nova"
TTS_MODEL="qwen3-tts-flash"

IMAGE_API_BASE_URL="https://api.evolink.ai"
IMAGE_API_KEY="your-image-key"

NEXT_PUBLIC_APP_NAME="AI 视频制作智能体"
```

### 4. 初始化数据库

开发环境可以直接推送 schema：

```bash
npx prisma db push
```

如果你更偏向迁移方式：

```bash
npx prisma migrate deploy
```

### 5. 启动项目

```bash
npm run dev
```

浏览器打开 [http://127.0.0.1:3000](http://127.0.0.1:3000)。

已有数据库如果使用过旧迁移，且实际业务库里缺少两张表，先确认 `DATABASE_URL` 指向正确库，再运行 `npx prisma db push`。旧迁移曾硬编码 `ai_video` 库名。

## 环境变量说明

| 变量名 | 必填 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` | 是 | Prisma 连接 MySQL 的地址 |
| `AI_BASE_URL` | 是 | OpenAI 兼容接口的基础地址，代码会直接调用聊天与 TTS 接口 |
| `AI_API_KEY` | 是 | 上述网关对应的 API Key |
| `AI_MODEL` | 是 | 主文本模型，用于意图分析、大纲生成、HTML 生成等 |
| `TTS_VOICE` | 否 | TTS 音色，默认 `nova` |
| `TTS_MODEL` | 否 | TTS 模型名，默认 `qwen3-tts-flash` |
| `IMAGE_API_BASE_URL` | 图片模式必填 | 图片生成服务地址，当前图片链路按 `z-image-turbo` 适配 |
| `IMAGE_API_KEY` | 图片模式必填 | 图片生成服务密钥 |
| `TTS_BASE_URL`、`TTS_API_KEY` | 否 | 在单独的语音网关生成旁白 |
| `PIPER_MODEL`、`PIPER_PATH` | 本机语音时 | ONNX 模型文件和 Piper 可执行文件。填写模型后使用本机 Piper |
| `COMFYUI_IMAGE_URL`、`COMFYUI_IMAGE_WORKFLOW` | 本机图片时 | ComfyUI 服务地址和带保存图片节点的 API 工作流绝对路径 |
| `COMFYUI_PROMPT_NODE`、`COMFYUI_PROMPT_FIELD` | 否 | 工作流中正向提示词的位置，默认节点 `4`、字段 `prompt` |
| `CHROMIUM_PATH` | 否 | 指定导出用 Chromium 路径，默认使用系统 Google Chrome |
| `NEXT_PUBLIC_APP_NAME` | 否 | 前端顶部显示的应用名称 |

说明：

- `AI_BASE_URL` 需要是 OpenAI 兼容协议地址。
- 图片模式可选 ComfyUI 或图片网关。只用 HTML 动画时可省略全部图片配置。
- 本机 ComfyUI 应使用 "Save (API Format)" 的工作流导出。停止生成会撤销该项目的排队任务，已经在 ComfyUI 上执行的镜头由服务端完成。
- `IMAGE_API_BASE_URL` 可以写成 `https://api.evolink.ai`，代码会自动补成 `/v1`。

## 使用方式

创作工作台示意如下，左侧管理项目，中间预览视频与分镜，右侧通过对话驱动生成和修改：

![创作工作台](docs/images/creation.png)

### 基本流程

1. 进入首页，选择 `图片轮播模式` 或 `HTML 动画模式`
2. 创建项目后，在聊天区输入主题、脚本或修改要求
3. 系统先生成视频大纲
4. 再逐镜生成图片或 HTML 动画，并同时生成旁白音频
5. 在预览区试听、查看字幕、切换分镜
6. 在完整大纲里试听或单独重新生成画面、旁白。对话中可输入“删除第 2 镜”。
7. 确认每镜的素材后点击“导出视频”，在本机渲染 1280×720、24 fps 的 H.264/AAC MP4。字幕开关同时作用于预览和导出。

新旁白将句段分别合成并按解码样本数对齐。旧项目的旁白时长在读取和导出时重新测量；重生成旧旁白可以得到实测句段时间。HTML 分镜的动画在独立 Chromium 页面渲染，预览和导出均限制外部资源。镜头之间使用直接切换。

### 推荐输入示例

- `帮我做一个 30 秒的视频，讲清楚什么是 RAG`
- `做一个科技感强一点的 AI Agent 工作流介绍`
- `把第 3 镜改成更偏数据可视化，不要人物`
- `删掉最后一镜，再补一个总结镜头`

## 常用命令

```bash
npm run dev
npm run build
npm start
npm run lint
npm test
npm run test:watch
npm run db:generate
npm run db:push
npm run db:studio
```

## 项目结构

```text
.
├── prisma/                    # Prisma schema 与迁移
├── src/
│   ├── app/                   # Next.js App Router 与 API 路由
│   │   └── openmontage/        # OpenMontage 审片、改稿和候选镜头界面
│   ├── components/            # UI、工作台、播放器、风格选择器
│   ├── hooks/                 # 生成流程相关 hooks
│   ├── lib/
│   │   ├── ai/                # AI、TTS、图片、HTML 生成封装
│   │   ├── prompts/           # Prompt 模板
│   │   ├── styles/            # 内置风格预设
│   │   ├── subtitle.ts        # 字幕切片
│   │   └── env.ts             # 环境变量校验
│   ├── stores/                # Zustand 状态
│   └── types/                 # 共享类型
├── data/
│   ├── audio/                 # 本地保存的旁白音频
│   └── images/                # 本地保存的分镜图片
├── tests/                     # 单元测试
└── docker-compose.yml         # 本地 MySQL
```

## 运行机制

- 对话入口：`/api/agent/chat`
- 大纲生成：`/api/outline`
- 图片分镜生成：`/api/frames/image`
- HTML 分镜生成：`/api/frames/html`
- 风格列表：`/api/styles`
- 本机合成：`/api/export`
- 静态资源回放：`/api/data/...`

项目会把生成结果写入数据库，同时把图片和音频落到本地 `data/` 目录。HTML 分镜则存入数据库里的 `videoSource` 字段。

## 开源使用建议

- 不要提交真实 `.env`
- 建议把 `data/images` 和 `data/audio` 作为运行时产物处理
- 如果要公开演示，先确认你使用的模型网关、图片接口和语音接口都有可再分发权限
- 如果打算部署到服务器，优先使用正式的 Prisma migration 流程，而不是仅靠 `db push`

## 关注公众号

如果你对 AI 编程、智能体、可视化内容创作或这个项目背后的工作流感兴趣，欢迎关注公众号获取后续更新：

![公众号二维码](docs/images/wechat-qr.jpg)

## 测试

```bash
npm test
```

当前仓库包含字幕、分镜操作、图片逻辑、样式预设等方面的测试。

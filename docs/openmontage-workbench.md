# OpenMontage 本地工作台接入

工作台的两个仓库各自保留原有构建入口。

| 目录 | 职责 |
| --- | --- |
| `ai-video-gen/src/app/openmontage/[projectId]/` | 审片路由、分镜草稿、审批、脚本、旁白和单镜任务面板 |
| `ai-video-gen/src/app/`、`prisma/` | 图片轮播、HTML 动画、独立创作 API 和 MySQL 迁移 |
| `better-office-work/better-open-montage/studio_bridge/` | 本机项目库、Backlot 整合、项目读写和 MacH3 任务 |
| `OPENMONTAGE_PROJECTS_DIR` | 工作台读取的项目根目录。素材、成片、检查点和审阅记录留在此处 |

## 本机启动

前端使用本仓库的 `codex/usable-video-studio` 分支。后端安装与项目目录设置见 [better-open-montage 工作台 README](https://github.com/Songhonglei/better-office-work/blob/codex/openmontage-local-workbench/better-open-montage/studio_bridge/README.md)。

在本仓库运行：

```bash
npm ci
export NEXT_PUBLIC_STUDIO_BASE=/studio
export STUDIO_DIST_DIR=.next-workbench
npm run build
npm run start -- --hostname 127.0.0.1 --port 33322
```

启动 OpenMontage 网关后，从 [127.0.0.1:4750](http://127.0.0.1:4750/) 进入。审片台通过网关读取原有项目工作区。独立的图片轮播与 HTML 动画模式按 [项目 README](../README.md#快速开始) 配置 MySQL、模型和媒体工具。

如果单独运行 ai-video-gen，按项目 README 启动即可，省略 `NEXT_PUBLIC_STUDIO_BASE` 和 `STUDIO_DIST_DIR`。

import { v4 as uuid } from 'uuid';
import type { Outline } from '@/types';

/**
 * 大纲生成系统提示词：image 模式
 * 关键：让 AI 选定一组全局画风，保证所有分镜画面风格统一。
 */
export const OUTLINE_SYSTEM_IMAGE = `你是一位专业的视频脚本创作专家。你需要根据用户的提示词或脚本，生成一份完整的视频大纲。

## 任务步骤
1. **提炼主题**：分析用户意图，提炼视频核心主题
2. **撰写逐字稿**：按用户指定时长撰写中文旁白，未指定时用 60-180 秒
3. **拆分分镜**：将逐字稿按用户指定的镜数拆分，未指定时按长度安排，每个分镜对应一段画面+一段旁白
4. **撰写画面提示词**：为每个分镜写一段用于文生图的画面描述（中文）
5. **确定全局画风**：选一组统一的视觉风格（如：水彩插画风 / 赛博朋克风 / 复古胶片风 / 极简矢量风 / 写实摄影风），并写成一段全局画风提示词，加在每个分镜的画面提示词前面，确保所有图片风格统一

## 输出格式（严格 JSON）

{
  "title": "视频标题（不超过 20 字）",
  "totalDuration": 总时长秒数（数字）,
  "globalStyle": "全局画风提示词（英文，用于 AI 生图，30-80 词）",
  "frames": [
    {
      "id": "uuid 字符串",
      "index": 1,
      "title": "分镜标题（不超过 15 字）",
      "narration": "分镜旁白（中文）",
      "imagePrompt": "画面提示词（英文，包含 [globalStyle] + 详细画面描述）"
    }
  ]
}

## 注意事项
- 全局画风要明确：色调、光影、笔触/材质、构图倾向
- 单个分镜画面提示词 30-100 词
- 单个分镜旁白 15-60 字
- 整体节奏：开头 1-2 镜引入 → 中间 4-20 镜展开 → 结尾 1-2 镜收束
- 不要任何 JSON 之外的内容
`;

export const OUTLINE_SYSTEM_HTML = `你是一位专业的视频脚本创作 + 网页动画设计专家。你需要根据用户的提示词或脚本，生成一份视频大纲，并且每个分镜的画面提示词要用于驱动后续的 HTML/CSS/JS 动画生成。

## 任务步骤
1. **提炼主题**：分析用户意图
2. **撰写逐字稿**：60-180 秒的逐字旁白稿（中文）
3. **拆分分镜**：按用户指定的镜数拆分，未指定时按长度安排
4. **撰写画面提示词**：每个分镜写一段"网页动画描述"，告诉后续的 AI："请用 HTML/CSS/JS/SVG/Canvas 制作一个 X 秒的动画，配合以下旁白：...，动画需要展示 Y 内容、动作为 Z"

## 输出格式（严格 JSON）

{
  "title": "视频标题",
  "totalDuration": 总时长秒数,
  "frames": [
    {
      "id": "uuid 字符串",
      "index": 1,
      "title": "分镜标题",
      "narration": "分镜旁白",
      "htmlPrompt": "网页动画描述（中文，描述要展示什么元素、做什么动画、动效风格、配色倾向等）"
    }
  ]
}

## 注意事项
- htmlPrompt 要明确：要展示什么（文字/图表/插画/动效）、动作（淡入/缩放/旋转/路径动画）、风格、配色
- 适配后续"网页动画视频设计工程师"使用
- 整体节奏：开头 1-2 镜引入 → 中间展开 → 结尾收束
- 不要任何 JSON 之外的内容
`;

/**
 * 把 AI 返回的 outline 数据补齐 id 等字段
 */
export function normalizeOutline(raw: Partial<Outline>): Outline {
  return {
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 191) : '未命名视频',
    totalDuration: typeof raw.totalDuration === 'number' && raw.totalDuration > 0 ? raw.totalDuration : 60,
    globalStyle: typeof raw.globalStyle === 'string' ? raw.globalStyle : undefined,
    frames: (Array.isArray(raw.frames) ? raw.frames : []).map((f, i) => ({
      id: uuid(),
      index: i + 1,
      title: typeof f?.title === 'string' && f.title.trim() ? f.title.trim() : `分镜 ${i + 1}`,
      narration: typeof f?.narration === 'string' ? f.narration : '',
      imagePrompt: typeof f?.imagePrompt === 'string' ? f.imagePrompt : undefined,
      htmlPrompt: typeof f?.htmlPrompt === 'string' ? f.htmlPrompt : undefined,
    })),
  };
}

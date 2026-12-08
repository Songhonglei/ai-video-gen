import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { analyzeIntent } from '@/lib/ai/intent';
import { generateOutline } from '@/lib/ai/outline';
import {
  modifyFrameContent,
  generateNewFrameContent,
  insertFrameIntoOutline,
  realignVideoSource,
} from '@/lib/ai/frame-ops';
import { generateNarration, generateVisual } from '@/lib/ai/frame-media';
import { beginProjectOperation } from '@/lib/project-operation';
import type {
  IntentResult,
  MessageMetadata,
  ProjectDetail,
  Outline,
  VideoSource,
  FrameOutline,
  ProjectType,
} from '@/types';

const schema = z.object({
  projectId: z.string().uuid(),
  content: z.string().min(1).max(2000),
});

const RECENT_HISTORY_ROUNDS = 3;

/**
 * POST /api/agent/chat
 * Agent 入口：接收用户提示词，意图分析后路由到具体能力。
 *
 * 路由：
 * - generate_outline / regenerate_outline → 生成新大纲
 * - regenerate_frame → 修改某个分镜的内容 + 重新生成画面/声音
 * - add_frame → 生成新分镜 + 插入 + 重新生成画面/声音
 * - delete_frame → 删除指定分镜，并保留其他分镜素材
 * - unknown → 友好提示
 */
export async function POST(req: NextRequest) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: '参数错误' }, { status: 400 });
  const { projectId, content } = parsed.data;
  const operation = beginProjectOperation(projectId, 'chat', req.signal);
  if (!operation) return NextResponse.json({ error: '项目正在处理其他操作，请稍候' }, { status: 409 });
  try {
    const project = await prisma.project.findUnique({ where: { uuid: projectId } });
    if (!project) return NextResponse.json({ error: '项目不存在' }, { status: 404 });

    // 1) 写入用户消息
    const userMessage = await prisma.message.create({
      data: {
        projectId,
        role: 'user',
        content,
        metadata: { kind: 'text' },
      },
    });

    // 2) 意图分析
    let intent: IntentResult;
    let assistantContent = '';
    let assistantMetadata: MessageMetadata = { kind: 'text' };
    let projectUpdate: Partial<{ title: string; outline: Outline; videoSource: VideoSource }> = {};
    const conversationContext = await buildConversationContext(projectId, RECENT_HISTORY_ROUNDS);
    const currentOutline = project.outline as unknown as Outline | null;
    const currentVideoSource = (project.videoSource as unknown as VideoSource) ?? { frames: [] };

    const explicitDeletion = content.trim().match(/^(?:请)?(?:删除|删掉|去掉)\s*第?\s*(\d+)\s*(?:个)?\s*(?:分镜|镜头|镜)[。！!]?$/u);
    if (explicitDeletion) {
      intent = { action: 'delete_frame', reason: '指定编号删除分镜', params: { frameIndex: Number(explicitDeletion[1]) } };
    } else if (!currentOutline) {
      intent = { action: 'generate_outline', reason: '创建首版大纲', params: {} };
    } else {
      intent = await analyzeIntent(projectId, content, operation.signal);
    }

    // 3) 按 action 路由
    switch (intent.action) {
      case 'generate_outline':
      case 'regenerate_outline': {
        const outline = await generateOutline(project.type as 'image' | 'html', content, {
          conversationContext: intent.action === 'regenerate_outline' ? conversationContext : undefined,
          signal: operation.signal,
          currentOutline: intent.action === 'regenerate_outline'
            ? ((project.outline as unknown as Outline) ?? null)
            : null,
        });
        projectUpdate.outline = outline;
        if (intent.action === 'generate_outline' && !project.outline) {
          projectUpdate.title = outline.title;
        }
        projectUpdate.videoSource = { frames: outline.frames.map(f => ({ id: f.id })) };
        assistantContent = `已为您生成大纲《${outline.title}》，共 ${outline.frames.length} 个分镜。`;
        assistantMetadata = { kind: 'outline', outline };
        break;
      }

      case 'regenerate_frame': {
        const result = await handleRegenerateFrame({
          projectId,
          projectType: project.type as ProjectType,
          styleId: project.styleId,
          currentOutline,
          currentVideoSource,
          signal: operation.signal,
          params: intent.params,
          conversationContext,
        });
        if (result.outline) projectUpdate.outline = result.outline;
        if (result.videoSource) projectUpdate.videoSource = result.videoSource;
        assistantContent = result.message;
        break;
      }

      case 'add_frame': {
        const result = await handleAddFrame({
          projectId,
          projectType: project.type as ProjectType,
          styleId: project.styleId,
          currentOutline,
          currentVideoSource,
          signal: operation.signal,
          params: intent.params,
          userHint: content,
          conversationContext,
        });
        if (result.outline) projectUpdate.outline = result.outline;
        if (result.videoSource) projectUpdate.videoSource = result.videoSource;
        assistantContent = result.message;
        if (result.outline) {
          assistantMetadata = { kind: 'outline', outline: result.outline };
        }
        break;
      }

      case 'delete_frame': {
        const number = Number(intent.params.frameIndex);
        const target = currentOutline?.frames[number - 1];
        if (!Number.isSafeInteger(number) || !currentOutline || !target) {
          assistantContent = '请指定现有分镜编号。';
          break;
        }
        const outline = {
          ...currentOutline,
          frames: currentOutline.frames.filter(frame => frame.id !== target.id)
            .map((frame, index) => ({ ...frame, index: index + 1 })),
        };
        projectUpdate = { outline, videoSource: realignVideoSource(outline, currentVideoSource) };
        assistantContent = `已删除第 ${number} 镜《${target.title}》。`;
        assistantMetadata = { kind: 'outline', outline };
        break;
      }

      default:
        assistantContent = `抱歉，我暂时还不理解您的指令。\n\n我能做的：\n• 创作新视频（输入主题即可）\n• 重新生成大纲\n• 修改某个分镜（"第 3 镜的旁白里加上年份"）\n• 新增分镜（"在第 2 镜后面加一个分镜讲讲爱因斯坦"）\n\n请试试："做一个 3 分钟介绍黑洞的视频"`;
    }

    // 4) 更新项目（如有）
    operation.signal.throwIfAborted();
    let updatedProject = project;
    if (Object.keys(projectUpdate).length) {
      updatedProject = await prisma.project.update({
        where: { uuid: projectId },
        data: projectUpdate as any,
      });
    }

    // 5) 写助手消息
    const assistantMessage = await prisma.message.create({
      data: {
        projectId,
        role: 'assistant',
        content: assistantContent,
        metadata: assistantMetadata as unknown as Prisma.InputJsonValue,
      },
    });

    // 6) 返回
    const detail: ProjectDetail = {
      uuid: updatedProject.uuid,
      title: updatedProject.title,
      type: updatedProject.type as 'image' | 'html',
      styleId: updatedProject.styleId,
      outline: (updatedProject.outline as unknown as Outline) ?? null,
      videoSource: (updatedProject.videoSource as unknown as VideoSource) ?? null,
      createdAt: updatedProject.createdAt.toISOString(),
      updatedAt: updatedProject.updatedAt.toISOString(),
      hasOutline: !!updatedProject.outline,
    };

    return NextResponse.json({
      userMessage: { ...userMessage, createdAt: userMessage.createdAt.toISOString() },
      assistantMessage: { ...assistantMessage, createdAt: assistantMessage.createdAt.toISOString() },
      project: detail,
      intent,
    });
  } catch (err) {
    console.error('[POST /api/agent/chat]', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'AI 处理失败' }, { status: 502 });
  } finally {
    operation.finish();
  }
}

// =============================================================================
// 内部：修改分镜
// =============================================================================

async function handleRegenerateFrame(opts: {
  projectId: string;
  projectType: ProjectType;
  styleId: string | null;
  currentOutline: Outline | null;
  currentVideoSource: VideoSource;
  signal: AbortSignal;
  params: Record<string, unknown>;
  conversationContext: string;
}): Promise<{
  outline?: Outline;
  videoSource?: VideoSource;
  message: string;
}> {
  const { projectId, projectType, styleId, currentOutline, currentVideoSource, params, conversationContext, signal } = opts;

  if (!currentOutline) {
    return { message: '当前项目还没有大纲，请先生成大纲。' };
  }

  // 1-based frameIndex → 0-based
  const frameIndex1 = Number(params.frameIndex) || 0;
  const frameIndex0 = frameIndex1 - 1;
  if (!Number.isSafeInteger(frameIndex1) || frameIndex0 < 0 || frameIndex0 >= currentOutline.frames.length) {
    return { message: `分镜编号 ${frameIndex1} 不存在（当前共 ${currentOutline.frames.length} 个分镜）。` };
  }

  const targetFrame = currentOutline.frames[frameIndex0];
  const modification = String(params.modification || '').trim();

  // 1) AI 修改分镜内容（narration / prompts）
  let updated: Partial<FrameOutline> = {};
  try {
    updated = await modifyFrameContent({
      type: projectType,
      outline: currentOutline,
      frameIndex: frameIndex0,
      userModification: modification,
      conversationContext,
      signal,
    });
  } catch (err) {
    console.error('[modifyFrameContent] 失败', err);
    return { message: `AI 修改分镜内容失败：${(err as Error).message}` };
  }

  const newFrames = currentOutline.frames.map((f, i) =>
    i === frameIndex0
      ? {
          ...f,
          title: updated.title || f.title,
          narration: updated.narration || f.narration,
          imagePrompt: projectType === 'image' ? (updated.imagePrompt || f.imagePrompt) : f.imagePrompt,
          htmlPrompt: projectType === 'html' ? (updated.htmlPrompt || f.htmlPrompt) : f.htmlPrompt,
        }
      : f,
  );
  const newOutline: Outline = { ...currentOutline, frames: newFrames };

  const frame = newFrames[frameIndex0];
  const sources = realignVideoSource(newOutline, currentVideoSource);
  const current = sources.frames[frameIndex0];
  const changedVoice = frame.narration !== targetFrame.narration;
  const changedVisual = frame.title !== targetFrame.title
    || frame.imagePrompt !== targetFrame.imagePrompt || frame.htmlPrompt !== targetFrame.htmlPrompt
    || (projectType === 'html' && changedVoice);
  const failures = await fillMedia({
    projectId, kind: projectType, styleId, outline: newOutline, frame, sources, index: frameIndex0, signal,
    visual: changedVisual || !modification || (!current.htmlCode && !current.imagePath),
    voice: changedVoice || !current.audioPath,
    changedVisual, changedVoice,
  });
  return {
    outline: newOutline,
    videoSource: sources,
    message: `已更新第 ${frameIndex1} 镜《${frame.title}》。${failures}`,
  };
}

// =============================================================================
// 内部：新增分镜
// =============================================================================

async function handleAddFrame(opts: {
  projectId: string;
  projectType: ProjectType;
  styleId: string | null;
  currentOutline: Outline | null;
  currentVideoSource: VideoSource;
  signal: AbortSignal;
  params: Record<string, unknown>;
  userHint: string;
  conversationContext: string;
}): Promise<{
  outline?: Outline;
  videoSource?: VideoSource;
  message: string;
}> {
  const { projectId, projectType, styleId, currentOutline, currentVideoSource, params, userHint, conversationContext, signal } = opts;

  if (!currentOutline) {
    return { message: '当前项目还没有大纲，请先生成大纲。' };
  }

  const afterIndex1 = Math.max(0, Math.trunc(Number(params.afterIndex) || 0));

  // 1) AI 生成新分镜内容
  let newContent;
  try {
    newContent = await generateNewFrameContent({
      type: projectType,
      outline: currentOutline,
      userHint: userHint,
      afterIndex: afterIndex1,
      conversationContext,
      signal,
    });
  } catch (err) {
    console.error('[generateNewFrameContent] 失败', err);
    return { message: `AI 生成新分镜内容失败：${(err as Error).message}` };
  }

  // AI 可能会回填更合适的 afterIndex
  const finalAfterIndex1 = afterIndex1 || Math.max(0, Math.trunc(Number(newContent.afterIndex) || 0));

  // 2) 构造新分镜
  const newFrame: FrameOutline = {
    id: crypto.randomUUID(),
    index: 0, // 会在 insertFrameIntoOutline 中重排
    title: newContent.title,
    narration: newContent.narration,
    imagePrompt: projectType === 'image' ? newContent.imagePrompt : undefined,
    htmlPrompt: projectType === 'html' ? newContent.htmlPrompt : undefined,
  };

  // 3) 插入到大纲
  const { outline: newOutline, insertAt } = insertFrameIntoOutline(currentOutline, newFrame, finalAfterIndex1);

  const sources = realignVideoSource(newOutline, currentVideoSource);
  const failures = await fillMedia({
    projectId, kind: projectType, styleId, outline: newOutline, frame: newOutline.frames[insertAt], sources,
    index: insertAt, signal, visual: true, voice: true, changedVisual: false, changedVoice: false,
  });
  return {
    outline: newOutline,
    videoSource: sources,
    message: `已插入第 ${insertAt + 1} 镜《${newFrame.title}》。${failures}`,
  };
}

async function fillMedia(opts: Parameters<typeof generateVisual>[0] & {
  index: number; visual: boolean; voice: boolean; changedVisual: boolean; changedVoice: boolean;
}) {
  const { sources, index, projectId, frame, signal } = opts;
  const source = sources.frames[index];
  const errors: string[] = [];
  if (opts.changedVisual) {
    delete source.imagePath;
    delete source.htmlCode;
  }
  if (opts.changedVoice) {
    delete source.audioPath;
    delete source.audioDuration;
    delete source.subtitles;
  }
  if (opts.visual) {
    try {
      Object.assign(source, await generateVisual(opts));
    } catch (error) {
      errors.push(`画面：${(error as Error).message}`);
    }
  }
  if (opts.voice && frame.narration.trim()) {
    try {
      Object.assign(source, await generateNarration(projectId, frame, signal));
    } catch (error) {
      errors.push(`旁白：${(error as Error).message}`);
    }
  }
  return errors.length ? ` 可在工作台重试：${errors.join('；')}` : '';
}

async function buildConversationContext(projectId: string, recentRounds: number): Promise<string> {
  const messages = await prisma.message.findMany({
    where: { projectId },
    orderBy: { createdAt: 'asc' },
    select: { role: true, content: true },
  });

  const normalized = messages
    .map(message => ({
      role: message.role as 'user' | 'assistant',
      content: message.content.trim(),
    }))
    .filter(message => message.content);

  if (normalized.length === 0) return '';

  const firstUser = normalized.find(message => message.role === 'user');
  const rounds: Array<{ user: string; assistants: string[] }> = [];
  let currentRound: { user: string; assistants: string[] } | null = null;

  for (const message of normalized) {
    if (message.role === 'user') {
      if (currentRound) rounds.push(currentRound);
      currentRound = { user: message.content, assistants: [] };
      continue;
    }

    if (!currentRound) {
      currentRound = { user: '', assistants: [message.content] };
    } else {
      currentRound.assistants.push(message.content);
    }
  }

  if (currentRound) rounds.push(currentRound);

  const recent = rounds
    .filter((round, index) => !(index === 0 && firstUser && round.user === firstUser.content))
    .slice(-recentRounds);

  const parts: string[] = [];

  if (firstUser) {
    parts.push('【最开始的用户需求】');
    parts.push(firstUser.content);
  }

  if (recent.length > 0) {
    parts.push(`【最近${recent.length}轮对话】`);
    recent.forEach((round, index) => {
      parts.push(`第${index + 1}轮`);
      if (round.user) {
        parts.push(`用户：${round.user}`);
      }
      round.assistants.forEach(reply => {
        parts.push(`助手：${reply}`);
      });
    });
  }

  return parts.join('\n');
}

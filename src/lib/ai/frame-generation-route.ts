import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { beginProjectOperation } from '@/lib/project-operation';
import { generateNarration, generateVisual, hasVisual } from './frame-media';
import { realignVideoSource } from './frame-ops';
import type { FrameSource, Outline, ProjectType, VideoSource } from '@/types';
import type { Prisma } from '@prisma/client';

const requestSchema = z.object({
  projectId: z.string().uuid(),
  frameIds: z.array(z.string().min(1)).min(1).optional(),
  regenerateVisual: z.boolean().optional(),
});

export async function generateProjectFrames(req: NextRequest, kind: ProjectType) {
  const parsed = requestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: '参数错误' }, { status: 400 });
  const { projectId, frameIds, regenerateVisual = false } = parsed.data;
  if (regenerateVisual && frameIds?.length !== 1) {
    return NextResponse.json({ error: '请选择单个分镜重新生成画面' }, { status: 400 });
  }
  const operation = beginProjectOperation(projectId, kind, req.signal);
  if (!operation) return NextResponse.json({ error: '项目正在处理其他操作，请稍候' }, { status: 409 });

  try {
    const project = await prisma.project.findUnique({ where: { uuid: projectId } });
    if (!project?.outline) {
      operation.finish();
      return NextResponse.json({ error: '项目或大纲不存在' }, { status: 404 });
    }
    if (project.type !== kind) {
      operation.finish();
      return NextResponse.json({ error: '分镜类型与项目不匹配' }, { status: 400 });
    }
    const outline = project.outline as unknown as Outline;
    const sources = realignVideoSource(outline, (project.videoSource as unknown as VideoSource) ?? { frames: [] });
    const targets = outline.frames.map((frame, index) => ({ frame, index }))
      .filter(({ frame }) => !frameIds || frameIds.includes(frame.id));
    if (!targets.length || frameIds?.some(id => !targets.some(({ frame }) => frame.id === id))) {
      operation.finish();
      return NextResponse.json({ error: '指定分镜不存在' }, { status: 404 });
    }

    const signal = operation.signal;
    let connected = true;
    const stream = new ReadableStream({
      async start(controller) {
        const encoder = new TextEncoder();
        const emit = (event: string, data: object) => {
          if (connected) controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        };
        const total = targets.length;
        let completed = 0;
        let failed = 0;
        const persist = async (index: number, update: Partial<FrameSource>) => {
          signal.throwIfAborted();
          const frames = [...sources.frames];
          frames[index] = { ...frames[index], ...update };
          await prisma.project.update({
            where: { uuid: projectId },
            data: { videoSource: { ...sources, frames } as unknown as Prisma.InputJsonValue },
          });
          sources.frames = frames;
        };
        try {
          emit('start', { total });
          for (const { frame, index } of targets) {
            if (signal.aborted) break;
            const { id: frameId } = frame;
            const existing = sources.frames[index];
            const needsVisual = regenerateVisual || !hasVisual(existing, kind);
            const needsVoice = !regenerateVisual && Boolean(frame.narration.trim()) && !existing.audioPath;
            if (!needsVisual && !needsVoice) {
              emit('skip', { frameId, current: ++completed, total });
              continue;
            }
            try {
              if (needsVisual) {
                emit('progress', { frameId, current: completed, total, phase: kind });
                const visual = await generateVisual({ projectId, kind, frame, outline, sources, styleId: project.styleId, signal });
                await persist(index, visual);
              }
              if (needsVoice) {
                emit('progress', { frameId, current: completed, total, phase: 'tts' });
                const voice = await generateNarration(projectId, frame, signal);
                await persist(index, voice);
              }
              emit('frame_done', { frameId, current: ++completed, total });
            } catch (error) {
              if (signal.aborted) break;
              failed++;
              emit('frame_error', { frameId, message: error instanceof Error ? error.message : '分镜生成失败' });
            }
          }
          if (signal.aborted) emit('aborted', { reason: '已中断，已保存的素材可以继续使用' });
          emit('done', { completed, failed, total, aborted: signal.aborted });
        } finally {
          operation.finish();
          if (connected) controller.close();
        }
      },
      cancel() {
        connected = false;
        operation.cancel();
      },
    });
    return new Response(stream, {
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform' },
    });
  } catch (error) {
    operation.finish();
    console.error('[generation]', error);
    return NextResponse.json({ error: '读取项目失败' }, { status: 500 });
  }
}

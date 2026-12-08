import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { generateNarration } from '@/lib/ai/frame-media';
import { realignVideoSource } from '@/lib/ai/frame-ops';
import { beginProjectOperation } from '@/lib/project-operation';
import type { Outline, VideoSource } from '@/types';
import type { Prisma } from '@prisma/client';

const schema = z.object({
  projectId: z.string().uuid(),
  frameId: z.string().min(1),
});

export async function POST(req: NextRequest) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: '参数错误' }, { status: 400 });
  const { projectId, frameId } = parsed.data;
  const operation = beginProjectOperation(projectId, 'tts', req.signal);
  if (!operation) return NextResponse.json({ error: '项目正在处理其他操作，请稍候' }, { status: 409 });
  try {
    const project = await prisma.project.findUnique({ where: { uuid: projectId } });
    if (!project?.outline) return NextResponse.json({ error: '项目或大纲不存在' }, { status: 404 });
    const outline = project.outline as unknown as Outline;
    const index = outline.frames.findIndex(frame => frame.id === frameId);
    if (index < 0) return NextResponse.json({ error: '分镜不存在' }, { status: 404 });
    const sources = realignVideoSource(outline, (project.videoSource as unknown as VideoSource) ?? { frames: [] });
    const voice = await generateNarration(projectId, outline.frames[index], operation.signal);
    sources.frames[index] = { ...sources.frames[index], ...voice };
    operation.signal.throwIfAborted();
    await prisma.project.update({
      where: { uuid: projectId }, data: { videoSource: sources as unknown as Prisma.InputJsonValue },
    });
    return NextResponse.json(voice);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : '旁白生成失败' }, { status: 502 });
  } finally {
    operation.finish();
  }
}

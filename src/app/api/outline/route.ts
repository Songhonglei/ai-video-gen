import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { beginProjectOperation } from '@/lib/project-operation';
import { prisma } from '@/lib/db';
import { generateOutline } from '@/lib/ai/outline';

const schema = z.object({
  projectId: z.string().uuid(),
  prompt: z.string().min(1).max(4000),
});

/**
 * POST /api/outline
 * 单独暴露大纲生成（便于直接调用、调试）。
 */
export async function POST(req: NextRequest) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: '参数错误' }, { status: 400 });
  const { projectId, prompt } = parsed.data;
  const operation = beginProjectOperation(projectId, 'outline', req.signal);
  if (!operation) return NextResponse.json({ error: '项目正在处理其他操作，请稍候' }, { status: 409 });
  try {
    const project = await prisma.project.findUnique({ where: { uuid: projectId } });
    if (!project) return NextResponse.json({ error: '项目不存在' }, { status: 404 });

    const outline = await generateOutline(project.type as 'image' | 'html', prompt, { signal: operation.signal });
    operation.signal.throwIfAborted();
    const updated = await prisma.project.update({
      where: { uuid: projectId },
      data: {
        outline: outline as any,
        videoSource: { frames: outline.frames.map(f => ({ id: f.id })) } as any,
        title: outline.title,
      },
    });

    return NextResponse.json({ outline, uuid: updated.uuid });
  } catch (err) {
    console.error('[POST /api/outline]', err);
    return NextResponse.json({ error: '大纲生成失败' }, { status: 500 });
  } finally {
    operation.finish();
  }
}

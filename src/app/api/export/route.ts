import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { beginProjectOperation } from '@/lib/project-operation';
import { ExportInputError, renderVideo } from '@/lib/video-render';
import type { Outline, ProjectType, VideoSource } from '@/types';

export const maxDuration = 600;
const schema = z.object({ projectId: z.string().uuid(), showSubtitles: z.boolean().default(true) });

export async function POST(req: NextRequest) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: '参数错误' }, { status: 400 });
  const { projectId, showSubtitles } = parsed.data;
  const operation = beginProjectOperation(projectId, 'export', req.signal);
  if (!operation) return NextResponse.json({ error: '项目正在处理其他操作，请稍候' }, { status: 409 });
  try {
    const project = await prisma.project.findUnique({ where: { uuid: projectId } });
    if (!project?.outline) return NextResponse.json({ error: '项目或大纲不存在' }, { status: 404 });
    const mp4 = await renderVideo({
      projectId,
      type: project.type as ProjectType,
      outline: project.outline as unknown as Outline,
      source: (project.videoSource as unknown as VideoSource) ?? { frames: [] },
      showSubtitles,
      signal: operation.signal,
    });
    return new NextResponse(new Uint8Array(mp4), {
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': String(mp4.length),
        'Content-Disposition': `attachment; filename="video.mp4"; filename*=UTF-8''${encodeURIComponent(project.title)}.mp4`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    if (operation.signal.aborted) return NextResponse.json({ error: '已取消导出' }, { status: 499 });
    if (error instanceof ExportInputError) return NextResponse.json({ error: error.message }, { status: 422 });
    console.error('[export]', error);
    return NextResponse.json({ error: `MP4 导出失败：${(error instanceof Error ? error.message : String(error)).split('\n')[0]}` }, { status: 500 });
  } finally {
    operation.finish();
  }
}

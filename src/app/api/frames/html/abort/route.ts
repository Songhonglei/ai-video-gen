import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { abortProjectOperation } from '@/lib/project-operation';

const schema = z.object({ projectId: z.string().uuid() });

/**
 * POST /api/frames/html/abort
 * 中断 HTML 生成。
 */
export async function POST(req: NextRequest) {
  const body = await req.json();
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: '参数错误' }, { status: 400 });
  const ok = abortProjectOperation(parsed.data.projectId, 'html');
  return NextResponse.json({ ok });
}

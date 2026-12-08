import { NextRequest, NextResponse } from 'next/server';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { resolveMedia } from '@/lib/local-media';

const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg',
};

export async function GET(_req: NextRequest, { params }: { params: { path: string[] } }) {
  try {
    const path = await resolveMedia(params.path);
    const mime = MIME[extname(path).toLowerCase()];
    if (!mime) return NextResponse.json({ error: '不支持的素材类型' }, { status: 404 });
    const data = await readFile(path);
    return new NextResponse(data, {
      headers: { 'content-type': mime, 'content-length': String(data.length), 'cache-control': 'private, max-age=3600' },
    });
  } catch {
    return NextResponse.json({ error: '文件不存在' }, { status: 404 });
  }
}

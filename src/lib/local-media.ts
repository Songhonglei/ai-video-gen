import { execFile } from 'node:child_process';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const DATA_ROOT = resolve(process.cwd(), 'data');

export async function runMedia(command: string, args: string[], signal?: AbortSignal) {
  try {
    return await run(command, args, { signal, timeout: 120_000, maxBuffer: 16 * 1024 * 1024, encoding: 'buffer' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`未安装 ${command}，请检查 PATH。`);
    }
    throw error;
  }
}

export function ffmpeg(args: string[], signal?: AbortSignal) {
  return runMedia(process.env.FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], signal);
}

export async function audioDuration(file: string, signal?: AbortSignal) {
  const { stdout } = await runMedia(process.env.FFPROBE_PATH || 'ffprobe', [
    '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=duration:format=duration',
    '-of', 'json', file,
  ], signal);
  const { streams, format } = JSON.parse(stdout.toString());
  const duration = Number(streams?.[0]?.duration ?? format?.duration);
  if (!streams?.length || !Number.isFinite(duration) || duration <= 0) throw new Error('无法读取有效的旁白时长');
  return duration;
}

export async function saveMedia(kind: 'audio' | 'images', projectId: string, ext: string, bytes: Buffer) {
  const filename = `${randomUUID()}.${ext}`;
  const dir = join(DATA_ROOT, kind, projectId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, filename), bytes);
  return `/api/data/${kind}/${projectId}/${filename}`;
}

export async function resolveMedia(parts: string[]) {
  if (!parts.length || parts.some(part => !part || part === '.' || part === '..' || /[/\\]/.test(part))) {
    throw new Error('素材路径无效');
  }
  const root = await realpath(DATA_ROOT);
  const file = await realpath(join(root, ...parts));
  if (!file.startsWith(root + sep)) throw new Error('素材路径无效');
  return file;
}

export function resolveProjectMedia(url: string, kind: 'audio' | 'images', projectId: string) {
  const parts = url.split('/');
  if (parts.length !== 6 || parts.slice(0, 4).join('/') !== `/api/data/${kind}` || parts[4] !== projectId) {
    throw new Error('素材不属于当前项目');
  }
  return resolveMedia(parts.slice(3));
}

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { env } from '@/lib/env';
import { ffmpeg, saveMedia } from '@/lib/local-media';
import { narrationSegments } from '@/lib/subtitle';
import type { SubtitleCue } from '@/lib/subtitle';

const SAMPLE_RATE = 24_000;

export async function generateAndSaveTTS(opts: {
  projectId: string;
  frameId: string;
  text: string;
  voice?: string;
  abortSignal?: AbortSignal;
  model?: string;
}): Promise<{ url: string; duration: number; format: 'wav'; subtitles: SubtitleCue[] }> {
  const { projectId, text, voice = env.TTS_VOICE, abortSignal, model = process.env.TTS_MODEL || 'qwen3-tts-flash' } = opts;
  const segments = narrationSegments(text);
  if (!segments.length) throw new Error('TTS 文本为空');
  const dir = await mkdtemp(join(tmpdir(), 'video-voice-'));
  const chunks: Buffer[] = [];
  const subtitles: SubtitleCue[] = [];
  let samples = 0;
  try {
    const raw = join(dir, 'phrase.audio');
    const pcm = join(dir, 'narration.pcm');
    const wav = join(dir, 'narration.wav');
    for (const segment of segments) {
      abortSignal?.throwIfAborted();
      const bytes = process.env.PIPER_MODEL
        ? await piperSpeech(segment, raw, process.env.PIPER_MODEL, abortSignal)
        : await gatewaySpeech(segment, voice, model, abortSignal);
      await writeFile(raw, bytes);
      const { stdout } = await ffmpeg(['-i', raw, '-f', 's16le', '-ac', '1', '-ar', String(SAMPLE_RATE), 'pipe:1'], abortSignal);
      if (!stdout.length) throw new Error('旁白音频为空');
      const startTime = samples / SAMPLE_RATE;
      samples += stdout.length / 2;
      subtitles.push({ text: segment.replace(/[，。！？；：,.!?;:]+$/u, ''), startTime, endTime: samples / SAMPLE_RATE });
      chunks.push(stdout);
    }
    await writeFile(pcm, Buffer.concat(chunks));
    await ffmpeg(['-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', '1', '-i', pcm, wav], abortSignal);
    const url = await saveMedia('audio', projectId, 'wav', await readFile(wav));
    return { url, duration: samples / SAMPLE_RATE, format: 'wav', subtitles };
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}

async function piperSpeech(text: string, output: string, model: string, signal?: AbortSignal) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.env.PIPER_PATH || 'piper', ['--model', model, '--output_file', output], {
      signal, stdio: ['pipe', 'ignore', 'pipe'],
    });
    let details = '';
    child.stderr.setEncoding('utf8').on('data', chunk => { details = (details + chunk).slice(-1000); });
    child.stdin.on('error', reject);
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(new Error(`Piper 配音失败：${details}`)));
    child.stdin.end(text + '\n');
  });
  return readFile(output);
}

async function gatewaySpeech(text: string, voice: string, model: string, signal?: AbortSignal) {
  const base = (process.env.TTS_BASE_URL || env.AI_BASE_URL).replace(/\/+$/, '');
  const key = process.env.TTS_API_KEY || env.AI_API_KEY;
  if (!base || !key) throw new Error('未配置 TTS 网关或本地 Piper');
  const timeout = AbortSignal.timeout(90_000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await fetch(`${base}/audio/speech`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', authorization: `Bearer ${key}`,
      accept: 'application/json, audio/mpeg;q=0.9, */*;q=0.5',
    },
    body: JSON.stringify({ model, voice, input: text, response_format: 'mp3' }),
    signal: requestSignal,
  });
  if (!response.ok) throw new Error(`TTS 请求失败 ${response.status}: ${(await response.text()).slice(0, 240)}`);
  if (response.headers.get('content-type')?.startsWith('application/json')) {
    const json = await response.json();
    if (json.error || json.code) throw new Error(`TTS 错误：${json.error?.message || json.message || json.code}`);
    const audio = json.audio || json.data;
    if (typeof audio === 'string') return Buffer.from(audio, 'base64');
    if (typeof json.url === 'string') {
      const download = await fetch(json.url, { signal: requestSignal });
      if (!download.ok) throw new Error(`TTS 音频下载失败 ${download.status}`);
      return Buffer.from(await download.arrayBuffer());
    }
    throw new Error('TTS 响应缺少音频');
  }
  return Buffer.from(await response.arrayBuffer());
}

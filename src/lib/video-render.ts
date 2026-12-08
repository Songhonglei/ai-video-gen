import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright-core';
import { audioDuration, ffmpeg, resolveProjectMedia } from '@/lib/local-media';
import { sanitizeAiHtml, wrapHtmlWithWatchdog } from '@/lib/iframe-utils';
import { splitSubtitles } from '@/lib/subtitle';
import { realignVideoSource } from '@/lib/ai/frame-ops';
import type { Outline, ProjectType, VideoSource } from '@/types';

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 24;
const SILENT_DURATION = 3;
const CAPTURE = `<!doctype html><meta charset="utf-8">
<style>
  * { box-sizing: border-box }
  body { margin: 0; width: 1280px; height: 720px; background: #0f172a; overflow: hidden; }
  iframe, img { position:absolute; inset:0; width:100%; height:100%; display:block; border:0 }
  img { object-fit:cover; transform-origin:center center }
  #caption { position:absolute; bottom:40px; left:50%; transform:translateX(-50%); width:max-content;
    max-width:1070px; text-align:center; color:#fff; background:#111827db; border-radius:12px;
    padding:9px 23px; font:600 34px/1.38 "PingFang SC","Noto Sans CJK SC",sans-serif; }
  [hidden] { display:none !important }
</style>
<iframe title="分镜" sandbox="allow-scripts" hidden></iframe>
<img alt="" hidden><div id="caption" hidden></div>`;

type RenderInput = {
  projectId: string;
  type: ProjectType;
  outline: Outline;
  source: VideoSource;
  showSubtitles: boolean;
  signal: AbortSignal;
};

export class ExportInputError extends Error {}

export async function renderVideo(input: RenderInput) {
  const { projectId, type, outline, signal, showSubtitles } = input;
  const source = realignVideoSource(outline, input.source);
  const shots = [];
  let elapsed = 0;
  let previousFrame = 0;
  for (const [index, frame] of outline.frames.entries()) {
    const media = source.frames[index];
    const missing = (field: string) => new ExportInputError(`第 ${index + 1} 镜缺少${field}，请先完成分镜生成。`);
    if (type === 'image' ? !media.imagePath : !media.htmlCode) throw missing('画面');
    if (frame.narration.trim() && !media.audioPath) throw missing('旁白');
    const image = type === 'image' ? await resolveProjectMedia(media.imagePath!, 'images', projectId) : null;
    const audio = media.audioPath ? await resolveProjectMedia(media.audioPath, 'audio', projectId) : null;
    const duration = audio ? await audioDuration(audio, signal) : SILENT_DURATION;
    elapsed += duration;
    const frameLimit = Math.max(previousFrame + 1, Math.ceil(elapsed * FPS - 1e-6));
    const frameCount = frameLimit - previousFrame;
    previousFrame = frameLimit;
    const cues = showSubtitles && audio
      ? media.subtitles ?? splitSubtitles(frame.narration, duration)
      : [];
    shots.push({ html: media.htmlCode ?? '', image, audio, cues, frameCount });
  }
  if (!shots.length) throw new ExportInputError('大纲没有可导出的分镜');
  if (elapsed > 600) throw new ExportInputError('单次导出最长 10 分钟，请分段导出');

  const work = await mkdtemp(join(tmpdir(), 'ai-video-render-'));
  try {
    const browser = await chromium.launch({
      channel: process.env.CHROMIUM_PATH ? undefined : 'chrome',
      executablePath: process.env.CHROMIUM_PATH || undefined,
      chromiumSandbox: true,
      timeout: 15_000,
    });
    const stop = () => { void browser.close().catch(() => {}); };
    signal.addEventListener('abort', stop, { once: true });
    try {
      signal.throwIfAborted();
      const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, serviceWorkers: 'block' });
      await context.route(/^https?:\/\//, route => {
        if (route.request().url() === 'http://render.invalid/' && route.request().isNavigationRequest() &&
          !route.request().frame().parentFrame()) {
          return route.fulfill({ contentType: 'text/html; charset=utf-8', body: CAPTURE });
        }
        return route.abort();
      });
      await context.routeWebSocket(/.*/, socket => socket.close());
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') });
      await page.clock.pauseAt(new Date('2025-01-01T00:00:01Z'));
      await page.goto('http://render.invalid/', { timeout: 10_000 });
      for (const [index, shot] of shots.entries()) {
        signal.throwIfAborted();
        let imageData = '';
        if (shot.image) {
          const format = shot.image.endsWith('.jpg') ? 'jpeg' : shot.image.endsWith('.webp') ? 'webp' : 'png';
          imageData = `data:image/${format};base64,${(await readFile(shot.image)).toString('base64')}`;
        }
        const html = shot.html ? wrapHtmlWithWatchdog(sanitizeAiHtml(shot.html), (shot.frameCount / FPS) * 1000 + 2500) : '';
        await page.evaluate(async ({ html, imageData }) => {
          const image = document.querySelector('img')!;
          const frame = document.querySelector('iframe')!;
          frame.hidden = !html;
          image.hidden = !imageData;
          if (html) {
            const loaded = new Promise<void>(resolve => frame.addEventListener('load', () => resolve(), { once: true }));
            frame.srcdoc = html;
            await loaded;
          } else {
            image.src = imageData;
            image.style.transform = '';
            await image.decode();
          }
        }, { html, imageData });
        const embedded = shot.html ? page.frames().find(frame => frame.parentFrame() === page.mainFrame()) : undefined;
        if (shot.html && !embedded) throw new Error(`第 ${index + 1} 镜 HTML 加载失败`);
        const prefix = `shot-${index}`;
        let lastMs = 0;
        for (let number = 0; number < shot.frameCount; number++) {
          signal.throwIfAborted();
          const time = number / FPS;
          const ms = Math.round(time * 1000);
          if (ms > lastMs) await page.clock.runFor(ms - lastMs);
          lastMs = ms;
          if (embedded) {
            await embedded.evaluate(now => {
              for (const animation of document.getAnimations()) {
                animation.pause();
                animation.currentTime = now;
              }
            }, ms);
          }
          const caption = shot.cues.find(cue => cue.startTime <= time && time < cue.endTime)?.text ?? '';
          await page.evaluate(({ caption, zoom }) => {
            const note = document.querySelector<HTMLElement>('#caption')!;
            note.textContent = caption;
            note.hidden = !caption;
            const image = document.querySelector('img')!;
            if (!image.hidden) image.style.transform = `scale(${zoom})`;
          }, { caption, zoom: 1 + 0.07 * number / shot.frameCount });
          const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
          await writeFile(join(work, `${prefix}-${number}.jpg`), Buffer.from(data, 'base64'));
        }

        const duration = (shot.frameCount / FPS).toFixed(9);
        await ffmpeg([
          '-framerate', String(FPS), '-i', join(work, `${prefix}-%d.jpg`),
          ...(shot.audio ? ['-i', shot.audio, '-af', 'apad']
            : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=mono:sample_rate=48000']),
          '-map', '0:v:0', '-map', '1:a:0', '-t', duration, '-c:v', 'libx264', '-preset', 'fast',
          '-crf', '19', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '1',
          join(work, `${prefix}.mov`),
        ], signal);
        await Promise.all(Array.from({ length: shot.frameCount }, (_, n) => rm(join(work, `${prefix}-${n}.jpg`))));
      }
    } finally {
      signal.removeEventListener('abort', stop);
      await browser.close();
    }

    const concat = join(work, 'shots.txt');
    await writeFile(concat, shots.map((_, index) => `file 'shot-${index}.mov'`).join('\n') + '\n');
    const output = join(work, 'final.mp4');
    await ffmpeg([
      '-f', 'concat', '-safe', '1', '-i', concat, '-map', '0:v:0', '-map', '0:a:0',
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', output,
    ], signal);
    return await readFile(output);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

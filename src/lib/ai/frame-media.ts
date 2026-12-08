import { generateAndSaveImage } from './image';
import { generateFrameHtml } from './html';
import { generateAndSaveTTS } from './tts';
import { getDefaultStyle, getStyleById } from '@/lib/styles/presets';
import type { FrameSource, FrameOutline, Outline, ProjectType, VideoSource } from '@/types';

export async function generateVisual(opts: {
  projectId: string;
  kind: ProjectType;
  styleId: string | null;
  outline: Outline;
  frame: FrameOutline;
  sources: VideoSource;
  signal?: AbortSignal;
}): Promise<Pick<FrameSource, 'imagePath' | 'htmlCode'>> {
  const { projectId, kind, styleId, outline, frame, sources, signal } = opts;
  if (kind === 'image') {
    const { url } = await generateAndSaveImage({
      projectId, frameId: frame.id, prompt: frame.imagePrompt || frame.title, abortSignal: signal,
    });
    return { imagePath: url };
  }
  const previousId = outline.frames[outline.frames.findIndex(item => item.id === frame.id) - 1]?.id;
  const htmlCode = await generateFrameHtml({
    frame, signal,
    globalScript: outline.frames.map(item => `[#${item.index}] ${item.title}: ${item.narration}`).join('\n'),
    stylePrompt: (getStyleById(styleId) || getDefaultStyle()).prompt,
    previousHtml: sources.frames.find(item => item.id === previousId)?.htmlCode ?? null,
  });
  return { htmlCode };
}

export async function generateNarration(projectId: string, frame: FrameOutline, signal?: AbortSignal) {
  const voice = await generateAndSaveTTS({
    projectId, frameId: frame.id, text: frame.narration, abortSignal: signal,
  });
  return { audioPath: voice.url, audioDuration: voice.duration, subtitles: voice.subtitles };
}

export function hasVisual(frame: FrameSource | undefined, type: ProjectType) {
  return Boolean(type === 'image' ? frame?.imagePath : frame?.htmlCode);
}

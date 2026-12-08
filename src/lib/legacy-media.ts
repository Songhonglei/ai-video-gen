import { audioDuration, resolveProjectMedia } from '@/lib/local-media';
import type { VideoSource } from '@/types';

export async function hydrateLegacyVideoSource(projectId: string, source: VideoSource | null) {
  if (!source) return null;
  const frames = [...source.frames];
  // Limit parallel ffprobe processes for older projects with many preexisting scenes.
  for (let i = 0; i < frames.length; i += 4) {
    await Promise.all(frames.slice(i, i + 4).map(async (frame, offset) => {
      if (!frame.audioPath || frame.subtitles) return;
      try {
        const file = await resolveProjectMedia(frame.audioPath, 'audio', projectId);
        frames[i + offset] = { ...frame, audioDuration: await audioDuration(file) };
      } catch {
        // Existing projects remain accessible when a legacy asset was moved or deleted.
      }
    }));
  }
  return { ...source, frames };
}

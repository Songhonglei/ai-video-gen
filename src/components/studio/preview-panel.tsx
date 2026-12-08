'use client';

import { studioPath } from '@/lib/studio-path';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useStudioStore } from '@/stores/studio-store';
import { PlayerBar } from './player-bar';
import { StoryboardStrip } from './storyboard-strip';
import { PreviewCanvas } from './preview-canvas';
import { PreviewToolbar } from './preview-toolbar';
import { usePlayer } from '@/components/player/use-player';
import { toast } from 'sonner';
import type { ProjectDetail } from '@/types';

interface PreviewPanelProps {
  project: ProjectDetail;
  onProjectChange: (p: ProjectDetail) => void;
  onFrameSelect: (id: string | null) => void;
}

export function PreviewPanel({ project, onProjectChange, onFrameSelect }: PreviewPanelProps) {
  const selectedFrameId = useStudioStore(s => s.selectedFrameId);
  const showSubtitle = useStudioStore(s => s.showSubtitle);
  const previewStageRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<AbortController | null>(null);
  const [exportStatus, setExportStatus] = useState<'idle' | 'rendering' | 'failed'>('idle');
  const [exportMessage, setExportMessage] = useState('');

  const frames = project.outline?.frames;
  const selectedIndex = frames?.findIndex(frame => frame.id === selectedFrameId) ?? -1;
  useEffect(() => {
    if (selectedIndex < 0) onFrameSelect(frames?.[0]?.id ?? null);
  }, [frames, selectedIndex, onFrameSelect]);
  useEffect(() => () => exportRef.current?.abort(), []);

  const refresh = useCallback(async () => {
    const response = await fetch(studioPath(`/api/projects/${project.uuid}`), { cache: 'no-store' });
    if (!response.ok) throw new Error('刷新项目失败');
    const detail: ProjectDetail = await response.json();
    onProjectChange(detail);
    return detail;
  }, [onProjectChange, project.uuid]);

  const player = usePlayer(project, Math.max(0, selectedIndex));
  const displayIndex = player.isPlaying ? player.currentIndex : Math.max(0, selectedIndex);
  const displayFrame = frames?.[displayIndex];
  const displaySource = project.videoSource?.frames.find(source => source.id === displayFrame?.id)
    ?? (displayFrame ? { id: displayFrame.id } : null);
  const durations = frames?.map(frame => project.videoSource?.frames.find(source => source.id === frame.id)?.audioDuration ?? 3) ?? [];
  const totalDuration = durations.reduce((total, duration) => total + duration, 0);
  const playhead = durations.slice(0, displayIndex).reduce((total, duration) => total + duration, 0) + player.currentTime;

  async function handleExport() {
    if (exportRef.current) return;
    const controller = new AbortController();
    exportRef.current = controller;
    player.pause();
    setExportStatus('rendering');
    setExportMessage('正在合成 MP4…');
    try {
      const response = await fetch(studioPath('/api/export'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId: project.uuid, showSubtitles: showSubtitle }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        throw new Error(failure?.error ?? '导出失败');
      }
      const url = URL.createObjectURL(await response.blob());
      const download = document.createElement('a');
      download.href = url;
      download.download = `${project.title.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'video'}.mp4`;
      document.body.appendChild(download);
      download.click();
      download.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setExportStatus('idle');
      setExportMessage('');
      toast.success('MP4 已导出');
    } catch (error) {
      const cancelled = controller.signal.aborted;
      setExportStatus(cancelled ? 'idle' : 'failed');
      setExportMessage(cancelled ? '' : (error as Error).message);
      if (!cancelled) toast.error((error as Error).message);
    } finally {
      exportRef.current = null;
    }
  }

  return (
    <div className="flex h-full flex-col bg-slate-50">
      <PreviewToolbar project={project} onProjectChange={onProjectChange} onRefresh={refresh} />
      <div className="flex-1 overflow-hidden p-4">
        <div ref={previewStageRef} className="preview-fullscreen-stage relative h-full w-full overflow-hidden bg-black">
          <PreviewCanvas project={project} frameSource={displaySource} showSubtitle={showSubtitle}
            currentTime={player.currentTime} isPlaying={player.isPlaying} audioRef={player.audioRef} />
        </div>
      </div>
      <PlayerBar project={project} totalDuration={totalDuration} isPlaying={player.isPlaying}
        currentTime={playhead} onTogglePlay={player.togglePlay} onStop={player.stop}
        previewRef={previewStageRef} exportStatus={exportStatus} exportMessage={exportMessage}
        onExport={handleExport} onCancelExport={() => exportRef.current?.abort()}
        onEnterFullscreenAutoPlay={player.play} />
      <audio ref={player.audioRef} src={displaySource?.audioPath && studioPath(displaySource?.audioPath)} preload="auto" />
      <StoryboardStrip project={project} onProjectChange={onProjectChange}
        selectedFrameId={selectedFrameId} onFrameSelect={id => id && player.seekToFrame(id)} />
    </div>
  );
}

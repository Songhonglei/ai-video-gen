'use client';

import { studioPath } from '@/lib/studio-path';
import { useState, useRef } from 'react';
import { toast } from 'sonner';
import { useStudioStore } from '@/stores/studio-store';
import type { ProjectDetail } from '@/types';

type Phase = 'image' | 'html' | 'tts' | 'done';
type Progress = { total: number; current: number; phase: Phase; aborted?: boolean; failed?: number };
type EventData = {
  frameId?: string; total: number; current: number; phase?: Phase;
  completed: number; failed: number; aborted?: boolean; message?: string;
};

export function useFrameGeneration({ project, onProjectRefresh }: {
  project: ProjectDetail;
  onProjectRefresh: () => Promise<unknown>;
}) {
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const running = useRef(false);
  const mark = useStudioStore(store => store.setGeneratingFrame);
  const url = `/api/frames/${project.type}`;

  async function start(frameIds?: string[], regenerateVisual = false) {
    if (running.current) return;
    running.current = true;
    setGenerating(true);
    setProgress(null);
    let summary: EventData | undefined;
    const errors: string[] = [];
    try {
      const response = await fetch(studioPath(url), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId: project.uuid, frameIds, regenerateVisual }),
      });
      if (!response.ok || !response.body) {
        const failure = await response.json().catch(() => null);
        throw new Error(failure?.error ?? '启动生成失败');
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let rest = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const events = (rest + decoder.decode(value, { stream: true })).split('\n\n');
        rest = events.pop() ?? '';
        for (const record of events) {
          const [event, data] = record.split('\n');
          if (!event?.startsWith('event: ') || !data?.startsWith('data: ')) continue;
          const payload: EventData = JSON.parse(data.slice(6));
          switch (event.slice(7)) {
            case 'start':
            case 'progress':
              mark(payload.frameId ?? null, payload.phase ?? null);
              setProgress({ total: payload.total, current: payload.current ?? 0, phase: payload.phase ?? project.type });
              break;
            case 'frame_done':
            case 'skip':
              setProgress({ total: payload.total, current: payload.current, phase: 'done' });
              break;
            case 'frame_error':
              errors.push(payload.message || '分镜生成失败');
              break;
            case 'done':
              summary = payload;
              setProgress({
                total: payload.total, current: payload.completed, phase: 'done',
                failed: payload.failed, aborted: payload.aborted,
              });
              break;
          }
        }
      }
      await onProjectRefresh();
      if (!summary) throw new Error('生成连接已中断，可刷新后继续生成');
      if (summary.aborted) toast.info('已中断，已保存的素材可以继续使用');
      else if (summary.failed) toast.error(`${summary.failed} 镜未完成：${errors[0]}`);
      else if (regenerateVisual) toast.success('画面已重新生成');
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      mark(null, null);
      running.current = false;
      setGenerating(false);
    }
  }

  async function abort() {
    try {
      const response = await fetch(studioPath(`${url}/abort`), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId: project.uuid }),
      });
      if (!response.ok) throw new Error('中断请求失败');
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return { generating, progress, start, abort };
}

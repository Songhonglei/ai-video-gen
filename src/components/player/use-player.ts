'use client';

import { useEffect, useRef, useState } from 'react';
import { useStudioStore } from '@/stores/studio-store';
import type { ProjectDetail } from '@/types';

export function usePlayer(project: ProjectDetail, selectedIndex: number) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [currentIndex, setCurrentIndex] = useState(selectedIndex);
  const select = useStudioStore(store => store.setSelectedFrameId);
  const markPlaying = useStudioStore(store => store.setIsPlaying);
  const frames = project.outline?.frames;
  const index = isPlaying ? currentIndex : selectedIndex;
  const frameId = frames?.[index]?.id;
  const audioPath = project.videoSource?.frames.find(frame => frame.id === frameId)?.audioPath;

  useEffect(() => { markPlaying(isPlaying); }, [isPlaying, markPlaying]);

  useEffect(() => {
    setPosition(0);
  }, [frameId, audioPath]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!isPlaying || !audio || !frames?.[index]) return;
    let cancelled = false;
    function next() {
      const nextIndex = index + 1;
      const nextFrame = frames?.[nextIndex];
      if (nextFrame) {
        setPosition(0);
        setCurrentIndex(nextIndex);
        select(nextFrame.id);
      } else {
        setIsPlaying(false);
        setPosition(0);
      }
    }
    if (!audioPath) {
      const start = performance.now();
      const clock = window.setInterval(() => setPosition((performance.now() - start) / 1000), 80);
      const timer = window.setTimeout(next, 3000);
      return () => {
        window.clearInterval(clock);
        window.clearTimeout(timer);
      };
    }
    const update = () => setPosition(audio.currentTime);
    const stopOnError = () => { if (!cancelled) setIsPlaying(false); };
    audio.addEventListener('timeupdate', update);
    audio.addEventListener('ended', next);
    audio.addEventListener('error', stopOnError);
    if (audio.ended) audio.currentTime = 0;
    void audio.play().catch(stopOnError);
    return () => {
      cancelled = true;
      audio.removeEventListener('timeupdate', update);
      audio.removeEventListener('ended', next);
      audio.removeEventListener('error', stopOnError);
    };
  }, [audioPath, frames, index, isPlaying, select]);

  function play() {
    if (isPlaying || !frames?.[selectedIndex]) return;
    setCurrentIndex(selectedIndex);
    setIsPlaying(true);
  }

  function pause() {
    audioRef.current?.pause();
    setIsPlaying(false);
  }

  function stop() {
    pause();
    const audio = audioRef.current;
    if (audio?.currentSrc) audio.currentTime = 0;
    setPosition(0);
  }

  function seekToFrame(id: string) {
    if (!frames?.some(frame => frame.id === id)) return;
    stop();
    select(id);
  }

  return {
    isPlaying, currentTime: position, currentIndex: index, audioRef,
    play, pause, stop, seekToFrame, togglePlay: () => isPlaying ? pause() : play(),
  };
}

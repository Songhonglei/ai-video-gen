import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { generateProjectFrames } from '@/lib/ai/frame-generation-route';
import { beginProjectOperation } from '@/lib/project-operation';

const fixture = vi.hoisted(() => ({
  find: vi.fn(),
  save: vi.fn(),
  visual: vi.fn(),
  voice: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ prisma: { project: { findUnique: fixture.find, update: fixture.save } } }));
vi.mock('@/lib/ai/frame-media', () => ({
  generateVisual: fixture.visual,
  generateNarration: fixture.voice,
  hasVisual: (frame: { htmlCode?: string }) => Boolean(frame.htmlCode),
}));

const projectId = '9597e608-69dd-4d8d-9def-446b107b5518';
const oldFrame = { id: 'shot', htmlCode: '<p>旧画面</p>' };
const voice = { audioPath: '/voice.wav', audioDuration: 1, subtitles: [] };

function request(force = false) {
  return new NextRequest('http://localhost/api/frames/html', {
    method: 'POST', body: JSON.stringify({ projectId, frameIds: ['shot'], regenerateVisual: force }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  fixture.find.mockResolvedValue({
    type: 'html', outline: { frames: [{ id: 'shot', narration: '旁白' }] },
    videoSource: { frames: [oldFrame] },
  });
  fixture.visual.mockResolvedValue({ htmlCode: '<p>新画面</p>' });
  fixture.voice.mockResolvedValue(voice);
});

describe('分镜生成 SSE', () => {
  it('重试已有画面但缺失的旁白', async () => {
    const body = await (await generateProjectFrames(request(), 'html')).text();
    expect(body).toContain('event: frame_done');
    expect(fixture.visual).not.toHaveBeenCalled();
    expect(fixture.save).toHaveBeenCalledWith(expect.objectContaining({
      data: { videoSource: { frames: [{ ...oldFrame, ...voice }] } },
    }));
  });

  it('单独换画面，保留旁白和字幕', async () => {
    fixture.find.mockResolvedValue({
      type: 'html', outline: { frames: [{ id: 'shot', narration: '旁白' }] },
      videoSource: { frames: [{ ...oldFrame, ...voice }] },
    });
    const body = await (await generateProjectFrames(request(true), 'html')).text();
    expect(body).toContain('event: frame_done');
    expect(fixture.voice).not.toHaveBeenCalled();
    expect(fixture.save).toHaveBeenCalledWith(expect.objectContaining({
      data: { videoSource: { frames: [{ ...oldFrame, ...voice, htmlCode: '<p>新画面</p>' }] } },
    }));
  });

  it('阻止同项目生成覆盖正在进行的操作', async () => {
    const active = beginProjectOperation(projectId, 'export');
    try {
      expect((await generateProjectFrames(request(), 'html')).status).toBe(409);
      expect(fixture.save).not.toHaveBeenCalled();
    } finally {
      active?.finish();
    }
  });

  it('将 TTS 失败显示为未完成', async () => {
    fixture.voice.mockRejectedValue(new Error('语音暂不可用'));
    const body = await (await generateProjectFrames(request(), 'html')).text();
    expect(body).toContain('event: frame_error');
    expect(body).toContain('"failed":1');
    expect(fixture.save).not.toHaveBeenCalled();
  });
});

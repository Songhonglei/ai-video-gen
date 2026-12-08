import { readFile } from 'node:fs/promises';
import { randomInt } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

type ComfyImage = { filename: string; subfolder: string; type: string };

export async function generateComfyImage(prompt: string, signal?: AbortSignal) {
  const base = process.env.COMFYUI_IMAGE_URL?.replace(/\/+$/, '');
  const template = process.env.COMFYUI_IMAGE_WORKFLOW;
  if (!base || !template) throw new Error('请配置 ComfyUI 服务地址和 API 工作流');
  const graph = JSON.parse(await readFile(template, 'utf8'));
  const promptNode = graph[process.env.COMFYUI_PROMPT_NODE || '4']?.inputs;
  const promptField = process.env.COMFYUI_PROMPT_FIELD || 'prompt';
  if (typeof promptNode?.[promptField] !== 'string') throw new Error('ComfyUI 工作流找不到指定的提示词输入');
  promptNode[promptField] = prompt;
  for (const node of Object.values(graph) as { inputs?: Record<string, unknown> }[]) {
    if (typeof node.inputs?.seed === 'number') node.inputs.seed = randomInt(2 ** 32);
    if (typeof node.inputs?.noise_seed === 'number') node.inputs.noise_seed = randomInt(2 ** 32);
  }

  const deadline = AbortSignal.timeout(20 * 60_000);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const queued = await fetch(`${base}/prompt`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: graph }), signal: requestSignal,
  });
  if (!queued.ok) throw new Error(`ComfyUI 提交失败 ${queued.status}: ${(await queued.text()).slice(0, 280)}`);
  const { prompt_id: id } = await queued.json() as { prompt_id?: string };
  if (!id) throw new Error('ComfyUI 未返回任务编号');
  try {
    while (!requestSignal.aborted) {
      const response = await fetch(`${base}/history/${encodeURIComponent(id)}`, { signal: requestSignal });
      if (!response.ok) throw new Error(`ComfyUI 查询任务失败 ${response.status}`);
      const task = (await response.json())[id] as {
        status?: { status_str?: string; completed?: boolean };
        outputs?: Record<string, { images?: ComfyImage[] }>;
      } | undefined;
      if (task?.status?.status_str === 'error') throw new Error(`ComfyUI 生成失败（任务 ${id}）`);
      const image = Object.values(task?.outputs ?? {}).flatMap(output => output.images ?? [])[0];
      if (image) {
        const params = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder, type: image.type });
        const result = await fetch(`${base}/view?${params}`, { signal: requestSignal });
        if (!result.ok) throw new Error(`ComfyUI 素材下载失败 ${result.status}`);
        return Buffer.from(await result.arrayBuffer());
      }
      if (task?.status?.completed) throw new Error('ComfyUI 工作流已结束，但未保存图片');
      await delay(1200, undefined, { signal: requestSignal });
    }
    throw requestSignal.reason;
  } finally {
    if (requestSignal.aborted) {
      // 只移除本项目的待运行任务。ComfyUI 的全局 interrupt 可能误伤其他项目。
      await fetch(`${base}/queue`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ delete: [id] }), signal: AbortSignal.timeout(2000),
      }).catch(() => {});
    }
  }
}

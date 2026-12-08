import OpenAI from 'openai';
import { env } from '@/lib/env';

/**
 * AI 客户端（OpenAI 兼容协议）
 * 通过 env 中的 baseURL 指向中转站，便于切换模型。
 */
export const aiClient = new OpenAI({
  apiKey: env.AI_API_KEY,
  baseURL: env.AI_BASE_URL,
  timeout: 120_000,
  maxRetries: 0,
});

export const DEFAULT_MODEL = env.AI_MODEL;

/**
 * JSON 模式调用：要求 AI 返回严格 JSON
 */
export async function callAIJson<T = unknown>(opts: {
  system: string;
  user: string;
  model?: string;
  temperature?: number;
  maxRetries?: number;
  signal?: AbortSignal;
}): Promise<T> {
  const { system, user, model = DEFAULT_MODEL, temperature = 0.7, maxRetries = 1, signal } = opts;
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try {
      const completion = await aiClient.chat.completions.create({
        model, temperature,
        response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      }, { signal });
      const value = completion.choices[0]?.message?.content?.trim();
      if (!value) throw new Error('AI 返回内容为空');
      return JSON.parse(value.replace(/^\`\`\`(?:json)?\s*|\s*\`\`\`$/gi, '')) as T;
    } catch (error) {
      if (signal?.aborted || attempt >= maxRetries) throw error;
    }
  }
}

/**
 * 文本模式调用
 */
export async function callAIText(opts: {
  system: string;
  user: string;
  model?: string;
  temperature?: number;
}): Promise<string> {
  const { system, user, model = DEFAULT_MODEL, temperature = 0.7 } = opts;
  const completion = await aiClient.chat.completions.create({
    model,
    temperature,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  });
  return completion.choices[0]?.message?.content || '';
}

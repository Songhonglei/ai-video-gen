import { NextRequest } from 'next/server';
import { generateProjectFrames } from '@/lib/ai/frame-generation-route';

export function POST(req: NextRequest) {
  return generateProjectFrames(req, 'image');
}

/** Prefix browser URLs that belong to this Next.js instance, including stored media URLs. */
export function studioPath(path: string): string {
  return path.startsWith('/api/') ? (process.env.NEXT_PUBLIC_STUDIO_BASE || '') + path : path;
}

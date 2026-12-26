import { getCloudflareContext } from "@opennextjs/cloudflare"

// (2026-12-26) 로그인 계열 시도 제한 — wrangler.jsonc 의 LOGIN_LIMITER(1분 10번) · 바인딩이 없으면(로컬) 통과
type Limiter = { limit(opts: { key: string }): Promise<{ success: boolean }> }
export async function overLoginLimit(key: string): Promise<boolean> {
  try {
    const { env } = await getCloudflareContext({ async: true })
    const lim = (env as unknown as { LOGIN_LIMITER?: Limiter }).LOGIN_LIMITER
    return lim ? !(await lim.limit({ key })).success : false
  } catch {
    return false
  }
}

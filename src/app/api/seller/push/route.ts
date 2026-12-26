// ============================================================================
// (2026-12-01) 판매자 앱 푸시 기기 등록 — 앱 세션(Bearer)
//   POST   { token, platform: "android"|"ios"|"web" }  → 이 기기로 알림 받기
//   DELETE { token }                                   → 로그아웃할 때 (이 기기 알림 끄기)
// 입점 심사 중(pending)에도 등록됨 — 승인·거절 알림을 받아야 하므로 (그래서 requireAdmin 대신 직접 확인)
// ============================================================================
import { NextResponse } from "next/server"
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"
import { getProductsDb } from "@/lib/products-db"
import { registerDevice, unregisterDevice } from "@/lib/push"
import { ADMIN_APP_SESSION_SECONDS, createAdminSession, getAdminSession, passwordTag, sessionMatchesPassword } from "@/lib/security"

const noStore = { "Cache-Control": "no-store" }
const fail = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status, headers: noStore })
const TOKEN_RE = /^[A-Za-z0-9_:\-.]{20,4096}$/

async function who(request: Request) {
  const session = await getAdminSession(request)
  if (!session || !session.app) return { err: fail(bi("판매자 앱 로그인이 필요합니다", "Partner app sign-in required"), 401) }
  const db = await getProductsDb()
  if (!db) return { err: fail(bi("서버 설정 오류(DB)", "Server configuration error (DB)"), 503) }
  if (session.uid !== "env") {
    const u = await db.prepare(`SELECT disabled, password_hash FROM store_users WHERE id = ?`).bind(session.uid).first<{ disabled: number; password_hash: string }>()
    if (!u || u.disabled) return { err: fail(bi("계정이 없거나 사용 중지되었습니다", "The account doesn't exist or is disabled"), 401) }
    if (!(await sessionMatchesPassword(session, u.password_hash))) return { err: fail(bi("비밀번호가 바뀌었습니다. 다시 로그인해 주세요", "The password was changed. Please sign in again"), 401) }
    return { session, db, v: await passwordTag(u.password_hash) }
  }
  return { session, db, v: undefined }
}

async function body(request: Request): Promise<{ token?: unknown; platform?: unknown }> {
  try { return (await request.json()) as { token?: unknown; platform?: unknown } } catch { return {} }
}

async function handlePOST(request: Request) {
  const g = await who(request)
  if ("err" in g) return g.err
  const b = await body(request)
  const token = typeof b.token === "string" ? b.token : ""
  if (!TOKEN_RE.test(token)) return fail(bi("잘못된 기기 토큰", "Invalid device token"))
  const platform = b.platform === "ios" || b.platform === "web" ? b.platform : "android"
  try {
    await registerDevice(g.db, { token, userId: g.session.uid, storeId: g.session.sid, platform })
  } catch {
    return fail(bi("알림 저장소가 없습니다 — migrations/0012_push_devices.sql 을 실행하세요", "Push table missing — run migrations/0012_push_devices.sql"), 503)
  }
  // (2026-12-01) 자동 연장: 앱을 열 때마다 여기로 오므로, 남은 기간이 절반(15일) 아래면 새 30일 토큰을 줌
  //   → 한 달에 한 번이라도 앱을 열면 다시 로그인할 일이 없음
  let renewed: string | null = null
  const left = g.session.exp - Math.floor(Date.now() / 1000)
  //   (2026-12-26) 비밀번호 표시(v)가 없는 예전 토큰도 바로 새 것으로 바꿈
  if (left < ADMIN_APP_SESSION_SECONDS / 2 || (g.v && !g.session.v)) {
    const { uid, role, sid, slug } = g.session
    renewed = await createAdminSession({ uid, role, sid, slug, v: g.v } as Parameters<typeof createAdminSession>[0], { app: true }).catch(() => null)
  }
  return NextResponse.json({ success: true, ...(renewed ? { token: renewed } : {}) }, { headers: noStore })
}

async function handleDELETE(request: Request) {
  const g = await who(request)
  if ("err" in g) return g.err
  const b = await body(request)
  const token = typeof b.token === "string" ? b.token : ""
  if (TOKEN_RE.test(token)) await unregisterDevice(g.db, token, g.session.uid).catch(() => {})
  return NextResponse.json({ success: true }, { headers: noStore })
}

export const POST = withLang(handlePOST)
export const DELETE = withLang(handleDELETE)

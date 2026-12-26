// ============================================================================
// (2026-12-02) 판매자 앱 → 웹 관리자 페이지 자동 로그인(1회용 입장권)
//   판매자 앱에서 이미 로그인했는데 관리자 페이지(브라우저)에서 또 로그인해야 했던 문제
//
//   POST /api/seller/handoff  { next?: "/admin/..." }   ← 앱 세션(Bearer)만
//     → { success, url }   url = /api/seller/handoff?h=<1회용 32바이트 hex>
//     · 서버가 웹용 관리자 세션(쿠키용 · 8시간)을 만들어 입장권과 함께 D1 에 잠깐 보관
//     · 앱 세션 토큰 자체는 주소에 절대 안 실음(브라우저 기록·로그에 남지 않게)
//   GET  /api/seller/handoff?h=…   ← 앱이 브라우저(Custom Tabs · SFSafariViewController)로 엶
//     → 입장권을 지우면서(1회용) 2분 안인지 확인 → 관리자 쿠키를 심고 → next 로 이동
//     · 이동은 meta refresh(같은 사이트 안 이동) — 쿠키가 SameSite=Strict 라서, 앱에서 바로 연 첫 요청 다음
//       "사이트 안에서 이동"이어야 쿠키가 확실히 실림(리디렉트 사슬은 첫 요청을 따라 교차 사이트로 볼 수 있음)
//     · 입장권이 없거나 지났으면 관리자 로그인 화면으로(예전처럼)
// ============================================================================
import { NextResponse } from "next/server"
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"
import { getProductsDb } from "@/lib/products-db"
import { ADMIN_SESSION_SECONDS, adminCookie, createAdminSession, getAdminSession, passwordTag, sessionMatchesPassword, verifyAdminSession } from "@/lib/security"

const noStore = { "Cache-Control": "no-store" }
const TTL_SECONDS = 120
const fail = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status, headers: noStore })

type D1 = NonNullable<Awaited<ReturnType<typeof getProductsDb>>>

async function ensureTable(db: D1) {
  await db
    .prepare(`CREATE TABLE IF NOT EXISTS admin_handoff (id TEXT PRIMARY KEY, token TEXT NOT NULL, next TEXT NOT NULL, created_at INTEGER NOT NULL)`)
    .run()
}

// 관리자 화면 안의 주소만 — 다른 사이트로 보내는 데 쓰이지 않게
function safeNext(v: unknown): string {
  const s = typeof v === "string" ? v : ""
  if (!/^\/(admin|seller)(\/[A-Za-z0-9\-_/]*)?(\?[A-Za-z0-9\-_=&.%]*)?$/.test(s) || s.includes("//")) return "/admin"
  return s
}

function hex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("")
}

async function handlePOST(request: Request) {
  const session = await getAdminSession(request)
  if (!session || !session.app) return fail(bi("판매자 앱 로그인이 필요합니다", "Partner app sign-in required"), 401)
  const db = await getProductsDb()
  if (!db) return fail(bi("서버 설정 오류(DB)", "Server configuration error (DB)"), 503)
  let v: string | undefined
  if (session.uid !== "env") {
    const u = await db.prepare(`SELECT disabled, password_hash FROM store_users WHERE id = ?`).bind(session.uid).first<{ disabled: number; password_hash: string }>()
    if (!u || u.disabled) return fail(bi("계정이 없거나 사용 중지되었습니다", "The account doesn't exist or is disabled"), 401)
    if (!(await sessionMatchesPassword(session, u.password_hash))) return fail(bi("비밀번호가 바뀌었습니다. 다시 로그인해 주세요", "The password was changed. Please sign in again"), 401)
    v = await passwordTag(u.password_hash)
  }
  let next = "/admin"
  try { next = safeNext(((await request.json()) as { next?: unknown }).next) } catch { /* 기본 /admin */ }

  // 웹용(쿠키) 세션 — 앱 세션과 서로 바꿔 쓸 수 없게 app 표시 없이 새로 만듦
  const web = await createAdminSession({ uid: session.uid, role: session.role, sid: session.sid, slug: session.slug, v })
  if (!web) return fail(bi("서버 설정 오류(세션)", "Server configuration error (session)"), 503)

  await ensureTable(db)
  const now = Math.floor(Date.now() / 1000)
  await db.prepare(`DELETE FROM admin_handoff WHERE created_at < ?`).bind(now - TTL_SECONDS).run()
  const id = hex(32)
  await db.prepare(`INSERT INTO admin_handoff (id, token, next, created_at) VALUES (?, ?, ?, ?)`).bind(id, web, next, now).run()

  const origin = new URL(request.url).origin
  return NextResponse.json({ success: true, url: `${origin}/api/seller/handoff?h=${id}` }, { headers: noStore })
}

function page(target: string, lang: "ko" | "en") {
  const t = target.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)
  const msg = lang === "ko" ? "관리자 페이지로 이동합니다…" : "Opening the admin page…"
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta http-equiv="refresh" content="0;url=${t}"><title>Stylepeek Partner</title></head>` +
    `<body style="font-family:system-ui,sans-serif;padding:32px;color:#555"><p>${msg}</p><p><a href="${t}">${lang === "ko" ? "이동하기" : "Continue"}</a></p></body></html>`
}

async function handleGET(request: Request) {
  const url = new URL(request.url)
  const lang: "ko" | "en" = /^ko/i.test(request.headers.get("accept-language") ?? "") ? "ko" : "en"
  const id = url.searchParams.get("h") ?? ""
  const toLogin = (next = "/admin") =>
    new NextResponse(page(`/admin-login?next=${encodeURIComponent(next)}${lang === "ko" ? "&lang=ko" : ""}`, lang), {
      status: 200,
      headers: { ...noStore, "Content-Type": "text/html; charset=utf-8" },
    })
  if (!/^[0-9a-f]{64}$/.test(id)) return toLogin()
  const db = await getProductsDb()
  if (!db) return toLogin()
  try {
    await ensureTable(db)
    const row = await db.prepare(`SELECT token, next, created_at FROM admin_handoff WHERE id = ?`).bind(id).first<{ token: string; next: string; created_at: number }>()
    await db.prepare(`DELETE FROM admin_handoff WHERE id = ?`).bind(id).run()   // 1회용 — 확인 결과와 상관없이 지움
    if (!row) return toLogin()
    const next = safeNext(row.next)
    if (Math.floor(Date.now() / 1000) - row.created_at > TTL_SECONDS) return toLogin(next)
    const s = await verifyAdminSession(row.token)
    if (!s || s.app) return toLogin(next)
    const target = lang === "ko" ? `${next}${next.includes("?") ? "&" : "?"}lang=ko` : next
    return new NextResponse(page(target, lang), {
      status: 200,
      headers: {
        ...noStore,
        "Content-Type": "text/html; charset=utf-8",
        "Set-Cookie": adminCookie(row.token, ADMIN_SESSION_SECONDS),
        "Referrer-Policy": "no-referrer",
      },
    })
  } catch {
    return toLogin()
  }
}

export const POST = withLang(handlePOST)
export const GET = withLang(handleGET)

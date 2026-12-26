// ============================================================================
// (2026-12-01) 판매자 앱 로그인 — POST /api/seller/login { email, password }
// ============================================================================
// 웹 관리자 로그인(/api/admin/login, 쿠키)과 같은 계정(store_users) · 같은 비밀번호 확인.
// 다른 점: 쿠키 대신 앱 세션 토큰(30일)을 JSON 으로 돌려줌 → 앱이 "Authorization: Bearer" 로 보냄
//   → 그 토큰으로 /api/admin/* (내 미용실·스타일·예약 등) 를 웹 관리자와 똑같은 권한으로 씀
//
// 입점 심사 중(pending)이어도 로그인은 됨 — status:"pending" 을 같이 돌려줘서 앱은 "심사 중" 화면을 보여 주고
//   푸시 기기만 등록(/api/seller/push) → 승인되면 알림을 받음. 관리자 API 는 승인 전엔 그대로 막힘(admin-guard).
// 거절·정지·없는 계정 → 실패
// ============================================================================
import { NextResponse } from "next/server"
import { getCloudflareContext } from "@opennextjs/cloudflare"
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"
import { getProductsDb } from "@/lib/products-db"
import { createAdminSession, passwordTag, verifyPassword } from "@/lib/security"
import { findUserByEmail, getStore, touchLogin } from "@/lib/stores-db"

const noStore = { "Cache-Control": "no-store" }
const fail = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status, headers: noStore })

type Limiter = { limit(opts: { key: string }): Promise<{ success: boolean }> }
async function overLimit(ip: string): Promise<boolean> {
  try {
    const { env } = await getCloudflareContext({ async: true })
    const lim = (env as unknown as { LOGIN_LIMITER?: Limiter }).LOGIN_LIMITER
    if (!lim) return false
    return !(await lim.limit({ key: `seller-login:${ip}` })).success
  } catch {
    return false
  }
}

const FAKE_HASH =
  "pbkdf2-sha256$100000$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000"

async function handlePOST(request: Request) {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown"
  if (await overLimit(ip)) return fail(bi("시도가 너무 많습니다. 1분 뒤 다시 해 주세요", "Too many attempts. Try again in a minute"), 429)

  let email = "", password = ""
  try {
    const b = (await request.json()) as { email?: unknown; password?: unknown }
    email = typeof b.email === "string" ? b.email.trim().slice(0, 254) : ""
    password = typeof b.password === "string" ? b.password.slice(0, 256) : ""
  } catch { /* 아래에서 실패 */ }
  if (!email || !password) return fail(bi("이메일과 비밀번호를 입력해 주세요", "Enter your email and password"))

  const db = await getProductsDb()
  if (!db) return fail(bi("서버 설정 오류(DB)", "Server configuration error (DB)"), 503)

  const user = await findUserByEmail(db, email).catch(() => null)
  const ok = await verifyPassword(password, user?.password_hash ?? FAKE_HASH)
  const bad = () => fail(bi("이메일 또는 비밀번호가 올바르지 않습니다. 비밀번호를 잊었다면 웹 판매자 로그인 화면에서 다시 정할 수 있어요", "Incorrect email or password. Forgot it? Reset it on the web partner sign-in page"), 401)
  if (!user || !ok || user.disabled) { await new Promise((r) => setTimeout(r, 400)); return bad() }

  let status: "active" | "pending" = "active"
  let who
  if (user.role === "platform") {
    who = { uid: user.id, role: "platform" as const, sid: null, slug: null, v: await passwordTag(user.password_hash) }
  } else {
    const store = user.store_id ? await getStore(db, user.store_id) : null
    if (!store) return bad()
    if (store.review_status === "rejected") {
      // (2026-12-26) code: 앱이 「신청 정보 지우기」(DELETE /api/seller/application)를 보여 줄 때 씀
      const why = store.review_note ? ` — ${store.review_note}` : ""
      return NextResponse.json(
        {
          success: false,
          code: "rejected",
          reason: store.review_note,
          error: bi(`입점 신청이 승인되지 않았습니다${why}. 웹 판매자 로그인 화면에서 신청 정보를 지우고 다시 신청할 수 있어요`, `Your store application was not approved${why}. You can erase it on the web partner sign-in page and apply again`),
        },
        { status: 403, headers: noStore }
      )
    }
    if (store.status === "suspended") return fail(bi("정지된 입점사입니다", "This store is suspended"), 403)
    status = store.status === "active" ? "active" : "pending"
    who = { uid: user.id, role: user.role, sid: store.id, slug: store.slug, v: await passwordTag(user.password_hash) }
  }

  // (2026-12-02) 업종 — 앱 첫 화면에 미용실 기능(헤어스타일 만들기·예약)·옷가게 기능(판매·상품)을 나눠 보여 줌
  //   등록한 미용실·매장이 아직 없으면(심사 중 등) 둘 다 false → 앱이 둘 다 보여 줌
  const kinds = { salon: false, shop: false }
  if (who.sid) {
    const has = async (table: string) => {
      try {
        const r = await db.prepare(`SELECT 1 AS x FROM ${table} WHERE store_id = ? LIMIT 1`).bind(who.sid).first<{ x: number }>()
        return !!r
      } catch { return false }
    }
    kinds.salon = await has("salons")
    kinds.shop = await has("shops")
  } else {
    kinds.salon = kinds.shop = true   // 플랫폼 운영자
  }

  const token = await createAdminSession(who, { app: true })
  if (!token) return fail(bi("세션 키 설정 오류", "Session key configuration error"), 503)
  await touchLogin(db, user.id).catch(() => {})
  return NextResponse.json({ success: true, token, role: who.role, status, kinds }, { headers: noStore })
}

export const POST = withLang(handlePOST)

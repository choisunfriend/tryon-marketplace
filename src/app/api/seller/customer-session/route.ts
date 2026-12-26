// ============================================================================
// (2026-12-02) 판매자 앱에서 판매자 계정 그대로 쇼핑·예약
//   POST  ← 판매자 앱 세션(Bearer)만  →  { success, token }   (손님 토큰 gy_… · 180일)
//   · 판매자 한 명당 손님 계정 하나(customers-db.sellerCustomerSession) — 처음이면 만들고 다음부터 같은 계정
//   · 판매자 앱(partner.js)이 쇼핑몰의 「로그인돼 있나?」(gyeol-auth-get)·로그인 버튼(gyeol-login)에 이 토큰으로 답함
//     → 판매자 앱에서는 SNS 로그인 없이 바로 구매·예약
// ============================================================================
import { NextResponse } from "next/server"
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"
import { clientInfo } from "@/lib/customer-auth"
import { AccountError, sellerCustomerSession } from "@/lib/customers-db"
import { getProductsDb } from "@/lib/products-db"
import { getAdminSession, sessionMatchesPassword } from "@/lib/security"

const noStore = { "Cache-Control": "no-store" }
const fail = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status, headers: noStore })

async function handlePOST(request: Request) {
  const session = await getAdminSession(request)
  if (!session || !session.app) return fail(bi("판매자 앱 로그인이 필요합니다", "Partner app sign-in required"), 401)
  if (session.uid === "env") return fail(bi("이 계정은 쇼핑용 계정을 만들 수 없어요", "This account can't shop"), 403)
  const db = await getProductsDb()
  if (!db) return fail(bi("서버 설정 오류(DB)", "Server configuration error (DB)"), 503)
  const u = await db.prepare(`SELECT id, email, disabled, password_hash FROM store_users WHERE id = ?`).bind(session.uid).first<{ id: string; email: string; disabled: number; password_hash: string }>()
  if (!u || u.disabled) return fail(bi("계정이 없거나 사용 중지되었습니다", "The account doesn't exist or is disabled"), 401)
  if (!(await sessionMatchesPassword(session, u.password_hash))) return fail(bi("비밀번호가 바뀌었습니다. 다시 로그인해 주세요", "The password was changed. Please sign in again"), 401)
  let platform: "ios" | "android" = "android"
  try { if (((await request.json()) as { platform?: unknown }).platform === "ios") platform = "ios" } catch { /* android */ }
  try {
    const r = await sellerCustomerSession(db, { id: u.id, email: u.email }, { platform, deviceLabel: "partner-app" }, clientInfo(request))
    return NextResponse.json({ success: true, token: r.token, created: r.created }, { headers: noStore })
  } catch (e) {
    if (e instanceof AccountError) return fail(bi("쇼핑용 계정이 사용 중지되었습니다", "The shopping account is disabled"), e.status ?? 403)
    return fail(bi("쇼핑용 계정을 준비하지 못했어요", "Couldn't prepare the shopping account"), 500)
  }
}

export const POST = withLang(handlePOST)

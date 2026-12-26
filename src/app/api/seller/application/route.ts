// ============================================================================
// (2026-12-26) 거절된 입점 신청 정보 지우기 — DELETE /api/seller/application { email, password, confirm: "DELETE" }
//   거절되면 로그인이 막혀 탈퇴도 재신청도 못 했음 → 로그인 없이 이메일·비밀번호로 본인 확인하고 지움
//   대표(owner) 계정 · 거절된 신청만. 승인·심사 중인 계정은 앱의 탈퇴(/api/seller/account)를 씀
// ============================================================================
import { NextResponse } from "next/server"
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"
import { fail, noStore } from "@/lib/admin-guard"
import { getProductsDb } from "@/lib/products-db"
import { overLoginLimit } from "@/lib/rate-limit"
import { verifyPassword } from "@/lib/security"
import { eraseRejectedStore } from "@/lib/store-withdraw"
import { findUserByEmail, getStore } from "@/lib/stores-db"

const FAKE_HASH = `pbkdf2-sha256$100000$${"0".repeat(32)}$${"0".repeat(64)}`

async function handleDELETE(request: Request) {
  if (await overLoginLimit(`seller-login:${request.headers.get("cf-connecting-ip") ?? "unknown"}`)) {
    return fail(bi("시도가 너무 많습니다. 1분 뒤 다시 해 주세요", "Too many attempts. Try again in a minute"), 429)
  }
  let email = "", password = "", confirm = ""
  try {
    const b = (await request.json()) as Record<string, unknown>
    email = typeof b.email === "string" ? b.email.trim().slice(0, 254) : ""
    password = typeof b.password === "string" ? b.password.slice(0, 256) : ""
    confirm = typeof b.confirm === "string" ? b.confirm : ""
  } catch { /* 아래에서 실패 */ }
  if (confirm !== "DELETE") return fail(bi('확인값이 필요합니다 (confirm: "DELETE")', 'Confirmation required (confirm: "DELETE")'))
  const db = await getProductsDb()
  if (!db) return fail(bi("서버 설정 오류(DB)", "Server configuration error (DB)"), 503)
  const user = await findUserByEmail(db, email)
  const ok = await verifyPassword(password, user?.password_hash ?? FAKE_HASH)
  if (!user || !ok || user.disabled) {
    await new Promise((r) => setTimeout(r, 400))
    return fail(bi("이메일 또는 비밀번호가 올바르지 않습니다", "Incorrect email or password"), 401)
  }
  const store = user.role === "owner" && user.store_id ? await getStore(db, user.store_id) : null
  if (!store || store.review_status !== "rejected") return fail(bi("거절된 신청이 아닙니다", "This isn't a rejected application"), 409)
  try {
    await eraseRejectedStore(db, store.id)
  } catch (e) {
    console.error("[seller/application] erase failed", e)
    return fail(bi("지우지 못했습니다. 잠시 뒤 다시 해 주세요", "Couldn't erase it. Please try again shortly"), 500)
  }
  return NextResponse.json({ success: true }, { headers: noStore })
}

export const DELETE = withLang(handleDELETE)

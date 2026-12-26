// ============================================================================
// (2026-12-26) 새 비밀번호 정하기 — POST /api/seller/password/reset { token, password }
//   링크는 1회용: 서명에 지금 비밀번호 해시가 섞여 있어, 바꾸는 순간 같은 링크와 다른 기기 로그인이 모두 끊김
// ============================================================================
import { NextResponse } from "next/server"
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"
import { fail, noStore } from "@/lib/admin-guard"
import { getProductsDb } from "@/lib/products-db"
import { overLoginLimit } from "@/lib/rate-limit"
import { checkResetToken, hashPassword, MIN_PASSWORD, resetTokenUid } from "@/lib/security"

async function handlePOST(request: Request) {
  if (await overLoginLimit(`pw-reset:${request.headers.get("cf-connecting-ip") ?? "unknown"}`)) {
    return fail(bi("시도가 너무 많습니다. 1분 뒤 다시 해 주세요", "Too many attempts. Try again in a minute"), 429)
  }
  let token = "", password = ""
  try {
    const b = (await request.json()) as { token?: unknown; password?: unknown }
    token = typeof b.token === "string" ? b.token : ""
    password = typeof b.password === "string" ? b.password : ""
  } catch { /* 아래에서 실패 */ }
  if (password.length < MIN_PASSWORD || password.length > 256) {
    return fail(bi(`비밀번호는 ${MIN_PASSWORD}자 이상이어야 합니다`, `Password must be at least ${MIN_PASSWORD} characters`))
  }
  const db = await getProductsDb()
  if (!db) return fail(bi("서버 설정 오류(DB)", "Server configuration error (DB)"), 503)
  const bad = () => fail(bi("링크가 만료되었거나 이미 사용되었습니다. 비밀번호 찾기를 다시 해 주세요", "This link has expired or was already used. Please request a new one"), 400)
  const uid = resetTokenUid(token)
  if (!uid) return bad()
  const user = await db.prepare(`SELECT id, password_hash, disabled FROM store_users WHERE id = ? AND role <> 'platform'`).bind(uid).first<{ id: string; password_hash: string; disabled: number }>()
  if (!user || user.disabled || !(await checkResetToken(token, user.password_hash))) return bad()
  // 같은 링크로 동시에 두 번 눌러도 한 번만 바뀌게 예전 해시까지 맞을 때만
  const r = await db.prepare(`UPDATE store_users SET password_hash = ? WHERE id = ? AND password_hash = ?`).bind(await hashPassword(password), user.id, user.password_hash).run()
  if (!r.meta?.changes) return bad()
  return NextResponse.json({ success: true }, { headers: noStore })
}

export const POST = withLang(handlePOST)

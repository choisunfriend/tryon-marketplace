// ============================================================================
// (2026-12-08) 판매자 계정 탈퇴 — DELETE /api/seller/account { password, confirm: "DELETE" }
// ============================================================================
// 앱스토어 5.1.1(v): 앱에서 가입할 수 있으면 앱 안에서 계정 삭제도 돼야 함 (판매자 앱 · 웹 관리자 둘 다 씀)
//   · 판매자 앱(Bearer 앱 세션) · 웹 관리자(쿠키 + 같은 출처) 모두 받음
//   · 입점 심사 중(pending)·거절된 입점사도 탈퇴할 수 있어야 해서 requireAdmin(active 만 통과) 대신 직접 확인
//   · 실수 방지: 비밀번호 다시 입력 + confirm "DELETE"
//   · 대표(owner) → 입점사 통째로 탈퇴 · 직원(staff) → 그 계정만 · 플랫폼 운영자 → 거절
//   무엇을 지우고 무엇을 남기는지: src/lib/store-withdraw.ts
// ============================================================================
import { NextResponse } from "next/server"
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"
import { getProductsDb } from "@/lib/products-db"
import { getAdminSession, isSameOriginWrite, sessionMatchesPassword, verifyPassword } from "@/lib/security"
import { deleteStaffUser, withdrawStore } from "@/lib/store-withdraw"

const noStore = { "Cache-Control": "no-store" }
const fail = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status, headers: noStore })

async function handleDELETE(request: Request) {
  const session = await getAdminSession(request)
  if (!session) return fail(bi("로그인이 필요합니다", "Sign-in required"), 401)
  if (!isSameOriginWrite(request)) return fail(bi("허용되지 않은 요청 출처입니다", "Request origin not allowed"), 403)
  if (session.uid === "env" || session.role === "platform") {
    return fail(bi("플랫폼 운영자 계정은 여기서 지울 수 없습니다", "Platform operator accounts can't be deleted here"), 403)
  }

  let password = "", confirm = ""
  try {
    const b = (await request.json()) as { password?: unknown; confirm?: unknown }
    password = typeof b.password === "string" ? b.password.slice(0, 256) : ""
    confirm = typeof b.confirm === "string" ? b.confirm : ""
  } catch { /* 아래에서 실패 */ }
  if (confirm !== "DELETE") return fail(bi('확인값이 필요합니다 (confirm: "DELETE")', 'Confirmation required (confirm: "DELETE")'))
  if (!password) return fail(bi("비밀번호를 입력해 주세요", "Enter your password"))

  const db = await getProductsDb()
  if (!db) return fail(bi("서버 설정 오류(DB)", "Server configuration error (DB)"), 503)

  const user = await db
    .prepare(`SELECT id, store_id, role, password_hash FROM store_users WHERE id = ?`)
    .bind(session.uid)
    .first<{ id: string; store_id: string | null; role: string; password_hash: string }>()
  if (!user) return fail(bi("계정이 없습니다", "The account doesn't exist"), 401)
  if (!(await sessionMatchesPassword(session, user.password_hash))) return fail(bi("비밀번호가 바뀌었습니다. 다시 로그인해 주세요", "The password was changed. Please sign in again"), 401)
  if (!(await verifyPassword(password, user.password_hash))) {
    await new Promise((r) => setTimeout(r, 400))
    return fail(bi("비밀번호가 올바르지 않습니다", "Incorrect password"), 401)
  }

  try {
    if (user.role === "owner" && user.store_id) {
      const r = await withdrawStore(db, user.store_id)
      return NextResponse.json({ success: true, scope: "store", keptBusinessRecords: r.keptBusinessRecords }, { headers: noStore })
    }
    if (user.role === "staff") {
      await deleteStaffUser(db, user.id)
      return NextResponse.json({ success: true, scope: "user" }, { headers: noStore })
    }
  } catch (e) {
    console.error("[seller/account] withdraw failed", e)
    return fail(bi("탈퇴 처리 중 오류가 났습니다. 잠시 뒤 다시 해 주세요", "Something went wrong. Please try again shortly"), 500)
  }
  return fail(bi("이 계정은 탈퇴할 수 없습니다", "This account can't be deleted"), 403)
}

export const DELETE = withLang(handleDELETE)

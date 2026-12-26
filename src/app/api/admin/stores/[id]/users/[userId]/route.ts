import { NextResponse } from "next/server"
import { fail, noStore, requireAdmin } from "@/lib/admin-guard"
import { resetUrl } from "@/lib/reset-mail"
import { createResetToken } from "@/lib/security"
import { deleteStaffUser, setUserDisabled } from "@/lib/store-withdraw"
import { getStoreUser } from "@/lib/stores-db"
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"

// (2026-12-26) 입점사 계정 하나 — 플랫폼 운영자: 어느 입점사든 · 대표: 자기 입점사의 직원만
//   PATCH  { disabled: boolean }  중지 · 재개
//   POST                          비밀번호 재설정 링크 만들기(24시간 · 1회용) → { url }
//   DELETE                        직원 계정 삭제 (대표 계정은 「탈퇴」로만)
type Ctx = { params: Promise<{ id: string; userId: string }> }
const ID = /^[A-Za-z0-9_-]{1,80}$/

async function target(request: Request, ctx: Ctx) {
  const g = await requireAdmin(request, { write: true })
  if ("err" in g) return g
  const { id, userId } = await ctx.params
  if (!ID.test(id) || !ID.test(userId)) return { err: fail(bi("잘못된 id", "Invalid id")) }
  const { session, db } = g
  if (session.role !== "platform" && (session.role !== "owner" || session.sid !== id)) return { err: fail(bi("권한이 없습니다", "No permission"), 403) }
  const user = await getStoreUser(db, id, userId)
  if (!user) return { err: fail(bi("계정이 없습니다", "The account doesn't exist"), 404) }
  if (session.role !== "platform" && user.role !== "staff") return { err: fail(bi("직원 계정만 관리할 수 있습니다", "You can only manage staff accounts"), 403) }
  return { db, user }
}

async function handlePATCH(request: Request, ctx: Ctx) {
  const t = await target(request, ctx)
  if ("err" in t) return t.err
  const body = (await request.json().catch(() => ({}))) as { disabled?: unknown }
  if (typeof body?.disabled !== "boolean") return fail(bi("disabled 는 true/false", "disabled must be true or false"))
  await setUserDisabled(t.db, t.user.id, body.disabled)
  return NextResponse.json({ success: true }, { headers: noStore })
}

async function handlePOST(request: Request, ctx: Ctx) {
  const t = await target(request, ctx)
  if ("err" in t) return t.err
  if (t.user.disabled) return fail(bi("중지된 계정입니다. 먼저 재개해 주세요", "This account is suspended. Resume it first"), 409)
  const token = await createResetToken(t.user.id, t.user.password_hash, 24 * 60 * 60)
  if (!token) return fail(bi("세션 키 설정 오류", "Session key configuration error"), 503)
  return NextResponse.json({ success: true, url: resetUrl(request, token) }, { headers: noStore })
}

async function handleDELETE(request: Request, ctx: Ctx) {
  const t = await target(request, ctx)
  if ("err" in t) return t.err
  if (t.user.role !== "staff") return fail(bi("대표 계정은 여기서 지울 수 없습니다", "Owner accounts can't be deleted here"), 403)
  await deleteStaffUser(t.db, t.user.id)
  return NextResponse.json({ success: true }, { headers: noStore })
}

export const PATCH = withLang(handlePATCH)
export const POST = withLang(handlePOST)
export const DELETE = withLang(handleDELETE)

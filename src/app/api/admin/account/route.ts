// ============================================================================
// (2026-12-12) 내 계정 — 비밀번호 · 개인정보 변경
//   GET   /api/admin/account  → 로그인 이메일 · 역할 · (대표면) 담당자 이름·연락처·연락 이메일
//   PATCH /api/admin/account  { currentPassword, newPassword?, email?, contactName?, contactPhone?, contactEmail? }
// ============================================================================
// · 웹 관리자(쿠키) · 판매자 앱(Bearer) 둘 다 받음 — requireAdmin(write) 로 같은 출처·계정 상태 확인
// · 무엇을 바꾸든 현재 비밀번호를 다시 확인 (세션을 훔쳐도 계정을 못 빼앗게)
// · 담당자 정보(stores.contact_*)는 대표(owner)만 · 직원은 자기 로그인 이메일·비밀번호만
// · 플랫폼 비상 로그인(ADMIN_PASSWORD, uid "env")은 바꿀 계정이 없어 거절 — 비밀번호는 Cloudflare secret 에서 바꿈
// ============================================================================
import { NextResponse } from "next/server"
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"
import { fail, noStore, requireAdmin } from "@/lib/admin-guard"
import { ADMIN_SESSION_SECONDS, adminCookie, createAdminSession, hashPassword, MIN_PASSWORD, passwordTag, verifyPassword } from "@/lib/security"
import { EMAIL_RE, getStore } from "@/lib/stores-db"

type UserRow = { id: string; store_id: string | null; email: string; role: string; password_hash: string }

async function loadUser(db: Parameters<typeof getStore>[0], uid: string) {
  return db
    .prepare(`SELECT id, store_id, email, role, password_hash FROM store_users WHERE id = ?`)
    .bind(uid)
    .first<UserRow>()
}

async function handleGET(request: Request) {
  const g = await requireAdmin(request)
  if ("err" in g) return g.err
  const { session, db } = g
  if (session.uid === "env") {
    return NextResponse.json({ success: true, env: true, role: "platform", email: null, store: null }, { headers: noStore })
  }
  const user = await loadUser(db, session.uid)
  if (!user) return fail(bi("계정이 없습니다", "The account doesn't exist"), 401)
  const store = user.store_id ? await getStore(db, user.store_id) : null
  return NextResponse.json(
    {
      success: true,
      env: false,
      role: user.role,
      email: user.email,
      store: store
        ? {
            id: store.id,
            name: store.name,
            contactName: store.contact_name ?? "",
            contactPhone: store.contact_phone ?? "",
            contactEmail: store.contact_email ?? "",
            canEdit: user.role === "owner",
          }
        : null,
    },
    { headers: noStore }
  )
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : undefined)
const PHONE_RE = /^[0-9+()\-\s]{6,30}$/

async function handlePATCH(request: Request) {
  const g = await requireAdmin(request, { write: true })
  if ("err" in g) return g.err
  const { session, db } = g
  if (session.uid === "env") {
    return fail(bi("비상 로그인 계정은 여기서 바꿀 수 없습니다 (Cloudflare 의 ADMIN_PASSWORD 를 바꾸세요)", "The emergency sign-in can't be changed here (change ADMIN_PASSWORD in Cloudflare)"), 403)
  }

  let b: Record<string, unknown> = {}
  try { b = (await request.json()) as Record<string, unknown> } catch { /* 아래에서 실패 */ }
  const currentPassword = typeof b.currentPassword === "string" ? b.currentPassword.slice(0, 256) : ""
  const newPassword = typeof b.newPassword === "string" ? b.newPassword.slice(0, 256) : ""
  const email = str(b.email, 254)
  const contactName = str(b.contactName, 80)
  const contactPhone = str(b.contactPhone, 30)
  const contactEmail = str(b.contactEmail, 254)

  if (!currentPassword) return fail(bi("현재 비밀번호를 입력해 주세요", "Enter your current password"))
  const user = await loadUser(db, session.uid)
  if (!user) return fail(bi("계정이 없습니다", "The account doesn't exist"), 401)
  if (!(await verifyPassword(currentPassword, user.password_hash))) {
    await new Promise((r) => setTimeout(r, 400))
    return fail(bi("현재 비밀번호가 올바르지 않습니다", "Current password is incorrect"), 401)
  }

  // ── 검사
  if (newPassword) {
    if (newPassword.length < MIN_PASSWORD) return fail(bi(`새 비밀번호는 ${MIN_PASSWORD}자 이상이어야 합니다`, `The new password must be at least ${MIN_PASSWORD} characters`))
    if (newPassword === currentPassword) return fail(bi("새 비밀번호가 지금 비밀번호와 같습니다", "The new password is the same as the current one"))
  }
  const emailChanged = email !== undefined && email !== "" && email.toLowerCase() !== user.email.toLowerCase()
  if (email !== undefined && email !== "" && !EMAIL_RE.test(email)) return fail(bi("로그인 이메일 형식이 올바르지 않습니다", "Invalid sign-in email"))
  if (emailChanged) {
    const taken = await db.prepare(`SELECT 1 AS x FROM store_users WHERE email = ? COLLATE NOCASE AND id <> ?`).bind(email, user.id).first<{ x: number }>()
    if (taken) return fail(bi("이미 다른 계정이 쓰는 이메일입니다", "That email is already used by another account"), 409)
  }
  const contactTouched = contactName !== undefined || contactPhone !== undefined || contactEmail !== undefined
  if (contactTouched && (user.role !== "owner" || !user.store_id)) {
    return fail(bi("담당자 정보는 대표 계정만 바꿀 수 있습니다", "Only the owner account can change contact details"), 403)
  }
  if (contactPhone && !PHONE_RE.test(contactPhone)) return fail(bi("연락처 형식이 올바르지 않습니다", "Invalid phone number"))
  if (contactEmail && !EMAIL_RE.test(contactEmail)) return fail(bi("연락 이메일 형식이 올바르지 않습니다", "Invalid contact email"))

  // ── 저장
  let newHash = ""
  if (!newPassword && !emailChanged && !contactTouched) return fail(bi("바뀐 내용이 없습니다", "Nothing to change"))
  try {
    if (contactTouched) {
      const sets: string[] = []
      const vals: unknown[] = []
      if (contactName !== undefined) { sets.push("contact_name = ?"); vals.push(contactName || null) }
      if (contactPhone !== undefined) { sets.push("contact_phone = ?"); vals.push(contactPhone || null) }
      if (contactEmail !== undefined) { sets.push("contact_email = ?"); vals.push(contactEmail || null) }
      await db.prepare(`UPDATE stores SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`).bind(...vals, new Date().toISOString(), user.store_id).run()
    }
    if (emailChanged) await db.prepare(`UPDATE store_users SET email = ? WHERE id = ?`).bind(email, user.id).run()
    if (newPassword) {
      newHash = await hashPassword(newPassword)
      await db.prepare(`UPDATE store_users SET password_hash = ? WHERE id = ?`).bind(newHash, user.id).run()
    }
  } catch (e) {
    console.error("[admin/account] update failed", e)
    return fail(bi("저장하지 못했습니다. 잠시 뒤 다시 해 주세요", "Couldn't save. Please try again shortly"), 500)
  }
  // (2026-12-26) 비밀번호가 바뀌면 다른 기기 로그인은 모두 끊김 — 지금 쓰는 이 로그인만 새로 만들어 이어 줌
  const headers: Record<string, string> = { ...noStore }
  let token: string | null = null
  if (newHash) {
    token = await createAdminSession({ uid: session.uid, role: session.role, sid: session.sid, slug: session.slug, v: await passwordTag(newHash) }, { app: session.app })
    if (token && !session.app) headers["Set-Cookie"] = adminCookie(token, ADMIN_SESSION_SECONDS)
  }
  return NextResponse.json({ success: true, passwordChanged: !!newPassword, emailChanged, ...(token && session.app ? { token } : {}) }, { headers })
}

export const GET = withLang(handleGET)
export const PATCH = withLang(handlePATCH)

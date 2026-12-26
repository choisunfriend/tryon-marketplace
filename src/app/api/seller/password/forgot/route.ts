// ============================================================================
// (2026-12-26) 비밀번호 찾기 — POST /api/seller/password/forgot { email }
//   · 가입된 이메일이면 30분·1회용 링크를 메일로 보냄
//   · 가입 여부가 드러나지 않게, 있든 없든 같은 답을 같은 때에 줌(메일은 답을 준 뒤에 보냄)
//   · 플랫폼 운영자 계정은 제외 · 메일 설정(RESEND_API_KEY · MAIL_FROM)이 없으면 code "mail_off"
//     → 운영자가 /admin/stores 의 「계정 관리」에서 링크를 만들어 직접 전달
// ============================================================================
import { NextResponse } from "next/server"
import { getCloudflareContext } from "@opennextjs/cloudflare"
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"
import { fail, noStore } from "@/lib/admin-guard"
import { getProductsDb } from "@/lib/products-db"
import { overLoginLimit } from "@/lib/rate-limit"
import { mailReady, resetUrl, sendResetMail } from "@/lib/reset-mail"
import { createResetToken } from "@/lib/security"
import { EMAIL_RE, findUserByEmail } from "@/lib/stores-db"

async function handlePOST(request: Request) {
  let email = ""
  try {
    const b = (await request.json()) as { email?: unknown }
    email = typeof b.email === "string" ? b.email.trim().slice(0, 254) : ""
  } catch { /* 아래에서 실패 */ }
  if (!EMAIL_RE.test(email)) return fail(bi("이메일을 확인해 주세요", "Check the email address"))
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown"
  if ((await overLoginLimit(`pw-forgot:${ip}`)) || (await overLoginLimit(`pw-forgot-to:${email.toLowerCase()}`))) {
    return fail(bi("시도가 너무 많습니다. 1분 뒤 다시 해 주세요", "Too many attempts. Try again in a minute"), 429)
  }
  if (!mailReady()) {
    return NextResponse.json(
      { success: false, code: "mail_off", error: bi("지금은 메일을 보낼 수 없습니다. 고객센터로 연락해 주시면 재설정 링크를 보내 드립니다", "Email isn't available right now. Contact support and we'll send you a reset link") },
      { status: 503, headers: noStore }
    )
  }
  const db = await getProductsDb()
  if (!db) return fail(bi("서버 설정 오류(DB)", "Server configuration error (DB)"), 503)

  const work = (async () => {
    const user = await findUserByEmail(db, email)
    if (!user || user.disabled || user.role === "platform") return
    const token = await createResetToken(user.id, user.password_hash, 30 * 60)
    if (token) await sendResetMail(user.email, resetUrl(request, token))
  })().catch((e) => console.error("[pw-forgot]", e instanceof Error ? e.message : String(e)))
  try {
    const { ctx } = await getCloudflareContext({ async: true })
    ctx.waitUntil(work)
  } catch {
    await work
  }
  return NextResponse.json({ success: true }, { headers: noStore })
}

export const POST = withLang(handlePOST)

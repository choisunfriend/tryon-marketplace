// ============================================================================
// (2026-12-26) 비밀번호 재설정 메일 — Resend (예약 알림과 같은 RESEND_API_KEY · MAIL_FROM)
// ============================================================================
export function mailReady(): boolean {
  return !!process.env.RESEND_API_KEY && !!process.env.MAIL_FROM
}

/** 토큰은 # 뒤에 — 서버 기록·리퍼러에 남지 않게 */
export function resetUrl(request: Request, token: string): string {
  return `${new URL(request.url).origin}/seller/reset#t=${token}`
}

export async function sendResetMail(to: string, url: string): Promise<boolean> {
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.MAIL_FROM,
        to: [to],
        subject: "[Today's Stylepeek] 비밀번호 재설정 · Reset your password",
        html: `<p>아래 버튼을 눌러 새 비밀번호를 정해 주세요. 30분 동안 한 번만 쓸 수 있습니다.<br>Use the link below to set a new password. It works once, for 30 minutes.</p>
<p><a href="${url}">비밀번호 다시 정하기 / Reset password</a></p>
<p>요청하지 않으셨다면 이 메일은 무시하세요. 비밀번호는 바뀌지 않습니다.<br>If you didn't ask for this, ignore this email. Your password won't change.</p>`,
      }),
    })
    if (!r.ok) console.error("[reset-mail]", r.status)
    return r.ok
  } catch (e) {
    console.error("[reset-mail]", e instanceof Error ? e.message : String(e))
    return false
  }
}

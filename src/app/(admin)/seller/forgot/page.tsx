"use client"
/* eslint-disable @next/next/no-html-link-for-pages -- 관리자·신청 화면은 일반 <a> 이동 */

import { FormEvent, useState } from "react"
import { TranslateGuard } from "@/components/translate-guard"
import { LangSwitch } from "@/components/i18n/lang-switch"
import { useL } from "@/i18n/client"
import { siteConfig } from "@/lib/config"

// (2026-12-26) 비밀번호 찾기 — /seller/forgot
export default function SellerForgotPage() {
  const { L } = useL()
  const [email, setEmail] = useState("")
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle")
  const [error, setError] = useState("")
  const [mailOff, setMailOff] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setState("busy"); setError(""); setMailOff(false)
    try {
      const r = await fetch("/api/seller/password/forgot", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: email.trim() }) })
      const d = (await r.json().catch(() => ({}))) as { success?: boolean; error?: string; code?: string }
      if (!r.ok || !d.success) { setMailOff(d.code === "mail_off"); throw new Error(d.error ?? `HTTP ${r.status}`) }
      setState("sent")
    } catch (err) {
      setError(err instanceof Error ? err.message : "error"); setState("idle")
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 p-4">
      <TranslateGuard />
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4 rounded-lg border bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-semibold">{L("비밀번호 찾기", "Reset your password")}</h1>
          <LangSwitch />
        </div>
        {state === "sent" ? (
          <p className="text-sm">{L("가입된 이메일이면 재설정 링크를 보냈습니다. 30분 안에 메일의 링크를 눌러 주세요. 안 보이면 스팸함도 확인해 주세요.", "If that email has an account, we've sent a reset link. Open it within 30 minutes. Check your spam folder too.")}</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{L("판매자 계정 이메일로 재설정 링크를 보내 드립니다.", "We'll email a reset link to your seller account address.")}</p>
            <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder={L("이메일", "Email")} aria-label={L("이메일", "Email")} className="w-full rounded-md border px-3 py-2 text-sm" />
            {error && <p className="text-sm text-red-600">{error}</p>}
            {mailOff && <p className="text-sm"><a className="underline" href={`mailto:${siteConfig.contact.email}`}>{siteConfig.contact.email}</a></p>}
            <button type="submit" disabled={state === "busy" || !email} className="w-full rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
              {state === "busy" ? L("보내는 중…", "Sending…") : L("재설정 링크 받기", "Send reset link")}
            </button>
          </>
        )}
        <p className="text-center text-sm"><a href="/admin-login" className="underline">{L("판매자 로그인", "Seller sign in")}</a></p>
      </form>
    </div>
  )
}

"use client"
/* eslint-disable @next/next/no-html-link-for-pages -- 관리자·신청 화면은 일반 <a> 이동 */

import { FormEvent, useState } from "react"
import { TranslateGuard } from "@/components/translate-guard"
import { LangSwitch } from "@/components/i18n/lang-switch"
import { useL } from "@/i18n/client"

// (2026-12-26) 새 비밀번호 정하기 — /seller/reset#t=토큰 (토큰은 # 뒤라 서버 기록에 안 남음)
export default function SellerResetPage() {
  const { L } = useL()
  const [pw, setPw] = useState("")
  const [again, setAgain] = useState("")
  const [error, setError] = useState("")
  const [state, setState] = useState<"idle" | "busy" | "done">("idle")

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError("")
    if (pw !== again) return setError(L("비밀번호 두 칸이 서로 다릅니다", "The two passwords don't match"))
    setState("busy")
    try {
      const token = new URLSearchParams(window.location.hash.slice(1)).get("t") ?? ""
      const r = await fetch("/api/seller/password/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, password: pw }) })
      const d = (await r.json().catch(() => ({}))) as { success?: boolean; error?: string }
      if (!r.ok || !d.success) throw new Error(d.error ?? `HTTP ${r.status}`)
      window.history.replaceState(null, "", window.location.pathname)
      setState("done")
    } catch (err) {
      setError(err instanceof Error ? err.message : "error"); setState("idle")
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 p-4">
      <TranslateGuard />
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4 rounded-lg border bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-semibold">{L("새 비밀번호 정하기", "Set a new password")}</h1>
          <LangSwitch />
        </div>
        {state === "done" ? (
          <p className="text-sm">{L("비밀번호를 바꿨습니다. 앱과 웹에서 새 비밀번호로 다시 로그인해 주세요.", "Password changed. Sign in again with the new password in the app and on the web.")}</p>
        ) : (
          <>
            <input type="password" autoComplete="new-password" required minLength={10} maxLength={256} value={pw} onChange={(e) => setPw(e.target.value)} placeholder={L("새 비밀번호 (10자 이상)", "New password (10+ characters)")} aria-label={L("새 비밀번호", "New password")} className="w-full rounded-md border px-3 py-2 text-sm" />
            <input type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} placeholder={L("새 비밀번호 다시", "Repeat new password")} aria-label={L("새 비밀번호 다시", "Repeat new password")} className="w-full rounded-md border px-3 py-2 text-sm" />
            {error && <p className="text-sm text-red-600">{error}</p>}
            <button type="submit" disabled={state === "busy" || !pw || !again} className="w-full rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
              {state === "busy" ? L("바꾸는 중…", "Changing…") : L("비밀번호 바꾸기", "Change password")}
            </button>
          </>
        )}
        <p className="flex justify-center gap-4 text-sm">
          <a href="/seller/forgot" className="underline">{L("링크 다시 받기", "Get a new link")}</a>
          <a href="/admin-login" className="underline">{L("판매자 로그인", "Seller sign in")}</a>
        </p>
      </form>
    </div>
  )
}

"use client"
/* eslint-disable @next/next/no-html-link-for-pages -- 일반 <a> 이동 */

import { FormEvent, Suspense, useState } from "react"
import { useSearchParams } from "next/navigation"
import { TranslateGuard } from "@/components/translate-guard"
import { LangSwitch } from "@/components/i18n/lang-switch"
import { useL } from "@/i18n/client"

// 관리자 로그인 — 비밀번호는 서버(/api/admin/login)에서만 확인합니다.
// (2026-11-01) 입점사 계정은 이메일+비밀번호. 이메일을 비우면 플랫폼 비상 비밀번호(ADMIN_PASSWORD)로 확인.

function LoginForm() {
  const { L } = useL()
  const params = useSearchParams()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  // (2026-12-26) 거절된 신청 — 방금 확인된 이메일·비밀번호로 신청 정보를 지울 수 있게
  const [rejected, setRejected] = useState<{ email: string; password: string } | null>(null)
  const [notice, setNotice] = useState("")

  // 로그인 뒤 돌아갈 곳은 /admin 아래로만 (외부 주소로 튕기는 open redirect 방지)
  const nextRaw = params.get("next") ?? "/admin"
  const next = /^\/admin(\/[A-Za-z0-9/_-]*)?$/.test(nextRaw) ? nextRaw : "/admin"

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(""); setNotice(""); setRejected(null)
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      })
      const data = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; code?: string }
      if (data.code === "rejected") setRejected({ email: email.trim(), password })
      if (!res.ok || !data.success) throw new Error(data.error ?? `HTTP ${res.status}`)
      // (2026-11-01) #뒤(앱의 「미용실에 올리기」가 넘긴 스타일)는 로그인 뒤에도 이어 붙임
      window.location.href = next + (/^\/admin\/salons\/upload$/.test(next) ? window.location.hash : "")
    } catch (err) {
      setError(err instanceof Error ? err.message : L("로그인 실패", "Sign-in failed"))
      setPassword("")
    } finally {
      setBusy(false)
    }
  }

  async function erase() {
    if (!rejected || !window.confirm(L("신청 정보와 계정을 지울까요? 되돌릴 수 없습니다.", "Erase your application and account? This can't be undone."))) return
    setBusy(true)
    try {
      const res = await fetch("/api/seller/application", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...rejected, confirm: "DELETE" }) })
      const data = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string }
      if (!res.ok || !data.success) throw new Error(data.error ?? `HTTP ${res.status}`)
      setRejected(null); setError(""); setEmail("")
      setNotice(L("신청 정보를 지웠습니다. 같은 이메일로 다시 신청할 수 있어요.", "Your application was erased. You can apply again with the same email."))
    } catch (err) {
      setError(err instanceof Error ? err.message : "error")
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4 rounded-lg border bg-white p-6 shadow-sm">
      <TranslateGuard />
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{L("관리자 로그인", "Admin sign-in")}</h1>
        <LangSwitch />
      </div>
      <input
        type="email"
        autoComplete="username"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder={L("이메일 (입점사 계정)", "Email (store account)")}
        className="w-full rounded-md border px-3 py-2 text-sm"
      />
      <input
        type="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        placeholder={L("비밀번호", "Password")}
        className="w-full rounded-md border px-3 py-2 text-sm"
      />
      <p className="text-xs text-muted-foreground">{L("플랫폼 운영자 비상 로그인은 이메일을 비우고 비밀번호만 넣으세요.", "For platform operator emergency sign-in, leave the email empty and enter only the password.")}</p>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {notice && <p className="text-sm text-green-700">{notice}</p>}
      {rejected && (
        <button type="button" disabled={busy} onClick={erase} className="w-full rounded-md border border-red-300 px-3 py-2 text-sm text-red-700 disabled:opacity-50">
          {L("신청 정보 지우고 다시 신청하기", "Erase my application and start over")}
        </button>
      )}
      <button
        type="submit"
        disabled={busy || !password}
        className="w-full rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {busy ? L("확인 중…", "Checking…") : L("로그인", "Sign in")}
      </button>
      <p className="flex justify-center gap-4 text-sm">
        <a href="/seller/forgot" className="underline">{L("비밀번호 찾기", "Forgot password?")}</a>
        <a href="/seller/apply" className="underline">{L("입점 신청하기", "Apply as a seller")}</a>
      </p>
    </form>
  )
}

export default function AdminLoginPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-neutral-50 p-4">
      <Suspense>
        <LoginForm />
      </Suspense>
    </div>
  )
}

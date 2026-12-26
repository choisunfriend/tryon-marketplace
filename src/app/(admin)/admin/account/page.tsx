"use client"

import { FormEvent, useEffect, useState } from "react"
import { PageHeader } from "@/components/ui/page-header"
import { useL } from "@/i18n/client"
import { StoreUsers } from "@/components/admin/store-users"

// (2026-12-12) 내 계정 — 비밀번호 · 개인정보(로그인 이메일 · 담당자 이름·연락처·연락 이메일) 변경
//   서버: GET/PATCH /api/admin/account · 무엇을 바꾸든 현재 비밀번호 확인
//   판매자 앱 홈의 「비밀번호·개인정보 변경」 버튼도 이 화면을 엶(앱 로그인으로 자동 로그인)

type Account = {
  env: boolean
  role: "platform" | "owner" | "staff"
  email: string | null
  store: { id: string; name: string; contactName: string; contactPhone: string; contactEmail: string; canEdit: boolean } | null
}

const input = "w-full rounded-md border px-3 py-2 text-sm"
const label = "mb-1 block text-sm font-medium"

export default function AccountPage() {
  const { L, lang } = useL()
  const [acc, setAcc] = useState<Account | null>(null)
  const [loadErr, setLoadErr] = useState("")

  useEffect(() => {
    fetch("/api/admin/account", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => (d?.success ? setAcc(d as Account) : setLoadErr(d?.error ?? "error")))
      .catch(() => setLoadErr(lang === "ko" ? "불러오지 못했습니다" : "Couldn't load"))
  }, [lang])

  return (
    <div className="max-w-xl space-y-6">
      <PageHeader title={L("내 계정", "My account")} description={L("비밀번호와 개인정보를 바꿉니다", "Change your password and personal details")} />
      {loadErr && <p className="text-sm text-red-600">{loadErr}</p>}
      {acc?.env && (
        <p className="rounded-md border bg-amber-50 p-4 text-sm">
          {L("비상 로그인(ADMIN_PASSWORD)으로 들어왔습니다. 이 비밀번호는 Cloudflare 의 secret 에서 바꿉니다.", "You signed in with the emergency password (ADMIN_PASSWORD). Change it in Cloudflare secrets.")}
        </p>
      )}
      {acc && !acc.env && (
        <>
          <ProfileForm acc={acc} onSaved={setAcc} />
          <PasswordForm />
          {acc.role === "owner" && acc.store && (
            <section className="space-y-4 rounded-lg border bg-white p-6">
              <h2 className="text-lg font-semibold">{L("직원 계정", "Staff accounts")}</h2>
              <StoreUsers storeId={acc.store.id} staffOnly />
            </section>
          )}
        </>
      )}
    </div>
  )
}

async function patch(body: Record<string, string>) {
  const res = await fetch("/api/admin/account", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const d = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string }
  if (!res.ok || !d.success) throw new Error(d.error ?? `HTTP ${res.status}`)
  return d
}

function ProfileForm({ acc, onSaved }: { acc: Account; onSaved: (a: Account) => void }) {
  const { L } = useL()
  const [email, setEmail] = useState(acc.email ?? "")
  const [name, setName] = useState(acc.store?.contactName ?? "")
  const [phone, setPhone] = useState(acc.store?.contactPhone ?? "")
  const [cEmail, setCEmail] = useState(acc.store?.contactEmail ?? "")
  const [pw, setPw] = useState("")
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const canEdit = !!acc.store?.canEdit

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setMsg(null)
    try {
      const body: Record<string, string> = { currentPassword: pw, email: email.trim() }
      if (canEdit) Object.assign(body, { contactName: name, contactPhone: phone, contactEmail: cEmail })
      await patch(body)
      onSaved({ ...acc, email: email.trim(), store: acc.store && { ...acc.store, contactName: name, contactPhone: phone, contactEmail: cEmail } })
      setMsg({ ok: true, text: L("저장했습니다", "Saved") })
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "error" })
    } finally {
      setPw(""); setBusy(false)
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-lg border bg-white p-6">
      <h2 className="text-lg font-semibold">{L("개인정보", "Personal details")}</h2>
      {acc.store && <p className="text-sm text-muted-foreground">{acc.store.name} · {acc.role === "owner" ? L("대표", "Owner") : acc.role === "staff" ? L("직원", "Staff") : L("플랫폼 운영자", "Platform operator")}</p>}
      <div>
        <label className={label}>{L("로그인 이메일", "Sign-in email")}</label>
        <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} className={input} />
        <p className="mt-1 text-xs text-muted-foreground">{L("바꾸면 다음 로그인부터 새 이메일을 씁니다 (판매자 앱 포함).", "After changing it, use the new email to sign in (including the partner app).")}</p>
      </div>
      {acc.store && (
        <>
          <div>
            <label className={label}>{L("담당자 이름", "Contact name")}</label>
            <input value={name} disabled={!canEdit} onChange={(e) => setName(e.target.value)} className={input} maxLength={80} />
          </div>
          <div>
            <label className={label}>{L("연락처", "Phone")}</label>
            <input type="tel" value={phone} disabled={!canEdit} onChange={(e) => setPhone(e.target.value)} className={input} maxLength={30} />
          </div>
          <div>
            <label className={label}>{L("연락 이메일 (알림·정산 안내)", "Contact email (notices & payouts)")}</label>
            <input type="email" value={cEmail} disabled={!canEdit} onChange={(e) => setCEmail(e.target.value)} className={input} />
          </div>
          {!canEdit && <p className="text-xs text-muted-foreground">{L("담당자 정보는 대표 계정만 바꿀 수 있습니다.", "Only the owner account can change contact details.")}</p>}
        </>
      )}
      <div>
        <label className={label}>{L("현재 비밀번호 (확인용)", "Current password (to confirm)")}</label>
        <input type="password" autoComplete="current-password" required value={pw} onChange={(e) => setPw(e.target.value)} className={input} />
      </div>
      {msg && <p className={`text-sm ${msg.ok ? "text-green-700" : "text-red-600"}`}>{msg.text}</p>}
      <button type="submit" disabled={busy || !pw} className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
        {busy ? L("저장 중…", "Saving…") : L("개인정보 저장", "Save details")}
      </button>
    </form>
  )
}

function PasswordForm() {
  const { L } = useL()
  const [cur, setCur] = useState("")
  const [next, setNext] = useState("")
  const [again, setAgain] = useState("")
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setMsg(null)
    if (next.length < 10) return setMsg({ ok: false, text: L("새 비밀번호는 10자 이상이어야 합니다", "The new password must be at least 10 characters") })
    if (next !== again) return setMsg({ ok: false, text: L("새 비밀번호 두 칸이 서로 다릅니다", "The two new passwords don't match") })
    setBusy(true)
    try {
      await patch({ currentPassword: cur, newPassword: next })
      setMsg({ ok: true, text: L("비밀번호를 바꿨습니다. 앱과 다른 기기에서는 새 비밀번호로 다시 로그인해야 합니다.", "Password changed. Sign in again with the new password in the app and on other devices.") })
      setNext(""); setAgain("")
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "error" })
    } finally {
      setCur(""); setBusy(false)
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-lg border bg-white p-6">
      <h2 className="text-lg font-semibold">{L("비밀번호 변경", "Change password")}</h2>
      <input type="password" autoComplete="current-password" required placeholder={L("현재 비밀번호", "Current password")} value={cur} onChange={(e) => setCur(e.target.value)} className={input} />
      <input type="password" autoComplete="new-password" required placeholder={L("새 비밀번호 (10자 이상)", "New password (10+ characters)")} value={next} onChange={(e) => setNext(e.target.value)} className={input} />
      <input type="password" autoComplete="new-password" required placeholder={L("새 비밀번호 다시", "Repeat new password")} value={again} onChange={(e) => setAgain(e.target.value)} className={input} />
      {msg && <p className={`text-sm ${msg.ok ? "text-green-700" : "text-red-600"}`}>{msg.text}</p>}
      <button type="submit" disabled={busy || !cur || !next} className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
        {busy ? L("바꾸는 중…", "Changing…") : L("비밀번호 바꾸기", "Change password")}
      </button>
    </form>
  )
}

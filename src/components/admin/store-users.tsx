"use client"

import { useCallback, useEffect, useState } from "react"
import { useL } from "@/i18n/client"

// (2026-12-26) 입점사 계정 목록 — 중지·재개 · 비밀번호 재설정 링크 · 직원 삭제
//   운영자: /admin/stores 의 「계정 관리」 · 대표: 「내 계정」의 직원 계정(staffOnly)
type User = { id: string; email: string; role: "owner" | "staff"; disabled: number; last_login_at: string | null }

export function StoreUsers({ storeId, staffOnly = false }: { storeId: string; staffOnly?: boolean }) {
  const { L } = useL()
  const [users, setUsers] = useState<User[] | null>(null)
  const [error, setError] = useState("")
  const [link, setLink] = useState<{ email: string; url: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const base = `/api/admin/stores/${storeId}/users`

  const call = useCallback(async (url: string, method = "GET", body?: unknown) => {
    const r = await fetch(url, { method, cache: "no-store", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined })
    const d = await r.json().catch(() => ({}))
    if (!r.ok || !d.success) throw new Error(d.error ?? `HTTP ${r.status}`)
    return d
  }, [])

  const load = useCallback(
    () => call(base).then((d) => setUsers(d.users as User[])).catch((e) => setError(e instanceof Error ? e.message : String(e))),
    [base, call]
  )
  useEffect(() => { void load() }, [load])

  async function act(fn: () => Promise<unknown>) {
    setBusy(true); setError("")
    try { await fn(); await load() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const toggle = (u: User) => {
    if (!u.disabled && !window.confirm(L(`${u.email} 계정을 중지할까요?\n관리자 화면과 앱을 바로 못 쓰게 됩니다.`, `Suspend ${u.email}?\nThey lose access to the admin and the app right away.`))) return
    void act(() => call(`${base}/${u.id}`, "PATCH", { disabled: !u.disabled }))
  }
  const remove = (u: User) => {
    if (!window.confirm(L(`${u.email} 직원 계정을 삭제할까요? 되돌릴 수 없습니다.`, `Delete the staff account ${u.email}? This can't be undone.`))) return
    void act(() => call(`${base}/${u.id}`, "DELETE"))
  }
  const reset = (u: User) => void act(async () => setLink({ email: u.email, url: (await call(`${base}/${u.id}`, "POST")).url }))

  const shown = users?.filter((u) => !staffOnly || u.role === "staff")
  return (
    <div className="space-y-2 text-sm">
      {error && <p className="text-red-600">{error}</p>}
      {!shown && !error && <p className="text-muted-foreground">{L("불러오는 중…", "Loading…")}</p>}
      {shown?.length === 0 && <p className="text-muted-foreground">{staffOnly ? L("직원 계정이 없습니다.", "No staff accounts.") : L("계정이 없습니다.", "No accounts.")}</p>}
      <ul className="divide-y">
        {shown?.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <span className="break-all font-medium">{u.email}</span>
            <span className="text-xs text-muted-foreground">{u.role === "owner" ? L("대표", "Owner") : L("직원", "Staff")}</span>
            {!!u.disabled && <span className="text-xs text-red-700">{L("중지됨", "Suspended")}</span>}
            <span className="ml-auto space-x-3">
              <button type="button" disabled={busy} className="underline" onClick={() => toggle(u)}>{u.disabled ? L("재개", "Resume") : L("중지", "Suspend")}</button>
              {!u.disabled && <button type="button" disabled={busy} className="underline" onClick={() => reset(u)}>{L("비밀번호 재설정 링크", "Password reset link")}</button>}
              {u.role === "staff" && <button type="button" disabled={busy} className="text-red-700 underline" onClick={() => remove(u)}>{L("삭제", "Delete")}</button>}
            </span>
          </li>
        ))}
      </ul>
      {link && (
        <div className="space-y-1 rounded-md border bg-amber-50 p-3 text-xs">
          <p>{L(`${link.email} 본인에게만 전달하세요. 24시간 동안 한 번 쓸 수 있습니다.`, `Send this only to ${link.email}. It works once, for 24 hours.`)}</p>
          <input readOnly value={link.url} onFocus={(e) => e.target.select()} className="w-full rounded border bg-white px-2 py-1 font-mono" />
        </div>
      )}
    </div>
  )
}

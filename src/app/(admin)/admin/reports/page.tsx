"use client"

// ============================================================================
// (2026-12-17) 플랫폼 운영자 — 신고 처리 화면 (App Store 가이드라인 1.2)
//   · 들어온 신고를 오래된 순으로 보여 줍니다. 목표: 24시간 안에 처리
//   · 문제없음 / 삭제 / 삭제+경고(3회면 정지) / 삭제+입점사 정지 / 정지 해제
// ============================================================================

import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { useL } from "@/i18n/client"

interface Report {
  id: string
  target_type: string
  target_id: string
  salon_id: string | null
  store_id: string | null
  reason: string
  note: string | null
  status: string
  created_at: string
  report_count: number
  hidden: number
}

const REASON: Record<string, [string, string]> = {
  sexual: ["성적인 콘텐츠", "Sexual content"],
  violence: ["폭력·위험", "Violence or danger"],
  hate: ["혐오·괴롭힘", "Hate or harassment"],
  ip: ["저작권·상표 침해", "IP infringement"],
  spam: ["스팸·사기", "Spam or scam"],
  other: ["기타", "Other"],
}

function hoursSince(iso: string) {
  const t = Date.parse(iso.replace(" ", "T") + "Z")
  return Math.max(0, Math.floor((Date.now() - t) / 3600000))
}

export default function AdminReportsPage() {
  const { L } = useL()
  const [rows, setRows] = useState<Report[] | null>(null)
  const [all, setAll] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(() => {
    fetch(`/api/admin/reports?status=${all ? "all" : "open"}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => (d.success ? setRows(d.reports) : toast.error(d.error || "Error")))
      .catch(() => toast.error(L("불러오지 못했습니다", "Could not load")))
  }, [all, L])

  useEffect(() => {
    load()
    const t = setInterval(load, 60000)
    return () => clearInterval(t)
  }, [load])

  async function act(id: string, action: string) {
    setBusy(id + action)
    const r = await fetch("/api/admin/reports", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action }),
    }).then((x) => x.json()).catch(() => null)
    setBusy(null)
    if (r?.success) { toast.success(L("처리했습니다", "Done")); load() } else toast.error(r?.error || "Error")
  }

  return (
    <div className="mx-auto max-w-5xl p-6">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">{L("신고 처리", "Reports")}</h1>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
          {L("처리한 것도 보기", "Show resolved")}
        </label>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        {L("신고는 접수 후 24시간 안에 처리합니다. 성적인 콘텐츠 신고 1건, 또는 서로 다른 3명의 신고가 들어오면 자동으로 숨겨집니다.",
          "Handle every report within 24 hours. One sexual-content report, or reports from 3 different people, hide the item automatically.")}
      </p>
      {rows === null ? <p>{L("불러오는 중…", "Loading…")}</p> : rows.length === 0 ? (
        <p className="text-muted-foreground">{L("처리할 신고가 없습니다", "No reports to handle")}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left">
              <th className="p-2">{L("접수", "Received")}</th>
              <th className="p-2">{L("대상", "Target")}</th>
              <th className="p-2">{L("사유", "Reason")}</th>
              <th className="p-2">{L("상태", "Status")}</th>
              <th className="p-2">{L("처리", "Action")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const h = hoursSince(r.created_at)
              return (
                <tr key={r.id} className="border-b align-top">
                  <td className={`p-2 ${r.status === "open" && h >= 20 ? "font-semibold text-red-600" : ""}`}>
                    {r.created_at}<br />{h}{L("시간 전", "h ago")}
                  </td>
                  <td className="p-2">
                    {r.target_type === "salon" ? L("미용실", "Salon") : r.target_type === "product" ? L("의상(상품)", "Garment") : L("미용실 스타일", "Salon style")} · {r.target_id}
                    {r.salon_id && <><br />{L("미용실", "Salon")}: {r.salon_id}</>}
                    {r.store_id && <><br />{L("입점사", "Seller")}: {r.store_id}</>}
                    {r.hidden ? <><br /><span className="text-amber-600">{L("숨김 중", "Hidden")}</span></> : null}
                  </td>
                  <td className="p-2">
                    {L(...(REASON[r.reason] ?? [r.reason, r.reason]))} ({r.report_count}{L("명", " reporters")})
                    {r.note && <><br /><span className="text-muted-foreground">{r.note}</span></>}
                  </td>
                  <td className="p-2">{r.status}</td>
                  <td className="p-2">
                    {r.status === "open" ? (
                      <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act(r.id, "dismiss")}>{L("문제없음", "Dismiss")}</Button>
                        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act(r.id, "remove")}>{L("삭제", "Remove")}</Button>
                        <Button size="sm" variant="outline" disabled={!!busy || !(r.store_id || r.salon_id)} onClick={() => act(r.id, "warn")}>{L("삭제+경고", "Remove + warn")}</Button>
                        <Button size="sm" variant="destructive" disabled={!!busy || !(r.store_id || r.salon_id)} onClick={() => act(r.id, "suspend")}>{L("삭제+정지", "Remove + suspend")}</Button>
                      </div>
                    ) : (r.store_id || r.salon_id) ? (
                      <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => act(r.id, "unsuspend")}>{L("정지 해제", "Unsuspend")}</Button>
                    ) : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}

"use client"

// (2026-12-26) 규격 평가 창 — 버튼만, 글 입력 없음. 내 계정 > 내 예약에서 엶
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useL } from "@/i18n/use-l"
import { useCustomer } from "@/store/customer"

type Answers = Record<string, string | number | null>
type Opt = [string | number, string]

export function ReviewDialog({ bookingId, title, onClose }: { bookingId: string; title: string; onClose: () => void }) {
  const { L } = useL()
  const api = useCustomer((s) => s.api)
  const [v, setV] = useState<Answers>({})
  const [issues, setIssues] = useState<string[]>([])
  const [had, setHad] = useState(false)
  const [state, setState] = useState<"loading" | "ready" | "busy" | "error">("loading")
  const path = `/api/bookings/${bookingId}/review`

  useEffect(() => {
    let alive = true
    api<{ review: (Answers & { issues: string[] }) | null }>(path).then((r) => {
      if (!alive) return
      if (!r.ok) return setState("error")
      if (r.data.review) {
        const { issues: old, ...rest } = r.data.review
        setV(rest as Answers); setIssues(old); setHad(true)
      }
      setState("ready")
    })
    return () => { alive = false }
  }, [api, path])

  const unknown: Opt = ["unknown", L("모름", "Not sure")]
  const required: { key: string; label: string; options: Opt[] }[] = [
    { key: "preview_match", label: L("3D 미리보기와 비슷했나요?", "Did it match the 3D preview?"), options: [["similar", L("비슷함", "Similar")], ["slightly_different", L("조금 다름", "A bit different")], ["very_different", L("많이 다름", "Very different")], ["not_used", L("안 써 봄", "Didn't use it")]] },
    { key: "satisfaction", label: L("결과에 만족하나요? (5점이 가장 만족)", "How satisfied are you? (5 is best)"), options: [1, 2, 3, 4, 5].map((n): Opt => [n, String(n)]) },
    { key: "communication", label: L("요청을 잘 반영했나요?", "Did they follow your request?"), options: [["good", L("잘 반영", "Yes")], ["ok", L("보통", "Mostly")], ["poor", L("부족", "No")]] },
    { key: "price", label: L("가격은 안내대로였나요?", "Was the price as quoted?"), options: [["as_quoted", L("안내대로", "As quoted")], ["extra_told", L("추가됨 · 미리 안내", "Extra, told first")], ["extra_not_told", L("추가됨 · 안내 없음", "Extra, not told")]] },
    { key: "hair_type", label: L("내 모질", "My hair type"), options: [["straight", L("직모", "Straight")], ["wavy", L("반곱슬", "Wavy")], ["curly", L("곱슬", "Curly")], unknown] },
    { key: "thickness", label: L("모발 굵기", "Strand thickness"), options: [["fine", L("가늘음", "Fine")], ["medium", L("보통", "Medium")], ["coarse", L("굵음", "Coarse")], unknown] },
    { key: "density", label: L("숱", "Density"), options: [["low", L("적음", "Low")], ["medium", L("보통", "Medium")], ["high", L("많음", "High")], unknown] },
  ]
  const upkeep: Opt[] = [["easy", L("쉬움", "Easy")], ["ok", L("보통", "OK")], ["hard", L("어려움", "Hard")]]
  const issueOptions: [string, string][] = [
    ["too_short", L("너무 짧음", "Too short")], ["too_long", L("너무 긺", "Too long")], ["volume", L("볼륨", "Volume")], ["color", L("색", "Color")],
    ["damage", L("손상", "Damage")], ["waiting", L("대기 시간", "Waiting time")], ["other", L("여기에 없음", "Not listed")],
  ]
  const ready = required.every((q) => v[q.key] != null)

  async function send(method: "PUT" | "DELETE") {
    setState("busy")
    const r = await api(path, method === "PUT" ? { method, body: JSON.stringify({ ...v, issues }) } : { method })
    if (r.ok) {
      toast.success(method === "PUT" ? L("평가를 저장했어요", "Review saved") : L("평가를 지웠어요", "Review deleted"))
      onClose()
    } else {
      setState("ready")
      toast.error(r.data.error ?? L("저장하지 못했어요", "Couldn't save"))
    }
  }

  const row = (label: string, options: Opt[], on: (id: string | number) => boolean, pick: (id: string | number) => void) => (
    <div key={label} role="group" aria-label={label} className="space-y-1">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex flex-wrap gap-1">
        {options.map(([id, t]) => (
          <Button key={id} type="button" size="sm" aria-pressed={on(id)} variant={on(id) ? "default" : "outline"} onClick={() => pick(id)}>{t}</Button>
        ))}
      </div>
    </div>
  )

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{L("시술 평가", "Review your visit")}</DialogTitle>
          <DialogDescription>{title}</DialogDescription>
        </DialogHeader>
        {state === "loading" && <p className="text-sm text-muted-foreground">{L("불러오는 중…", "Loading…")}</p>}
        {state === "error" && <p role="alert" className="text-sm text-destructive">{L("평가를 불러오지 못했어요. 창을 닫고 다시 열어 주세요.", "Couldn't load the review. Close this and try again.")}</p>}
        {(state === "ready" || state === "busy") && (
          <>
            <div className="space-y-4">
              {required.map((q) => row(q.label, q.options, (id) => v[q.key] === id, (id) => setV({ ...v, [q.key]: id })))}
              {row(L("집에서 손질하기 (선택)", "Styling at home (optional)"), upkeep, (id) => v.upkeep === id, (id) => setV({ ...v, upkeep: v.upkeep === id ? null : id }))}
              {row(L("아쉬운 점 (선택, 여러 개)", "What could be better (optional)"), issueOptions, (id) => issues.includes(String(id)),
                (id) => setIssues(issues.includes(String(id)) ? issues.filter((x) => x !== id) : [...issues, String(id)]))}
              <p className="text-xs text-muted-foreground">
                {L("이름 없이 5명 이상 모인 결과만 AI 에이전트에게 제공돼요. 언제든 지울 수 있어요.", "Shared with AI agents without your name, and only as totals from 5 or more people. You can delete it any time.")}
              </p>
            </div>
            <DialogFooter>
              {had && <Button variant="ghost" className="text-destructive" disabled={state === "busy"} onClick={() => void send("DELETE")}>{L("평가 지우기", "Delete review")}</Button>}
              <Button disabled={!ready || state === "busy"} onClick={() => void send("PUT")}>{L("저장", "Save")}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

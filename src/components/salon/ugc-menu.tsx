"use client"

// ============================================================================
// (2026-12-17) 미용실 스타일 카드의 「⋯」 메뉴 — 신고 · 차단 (App Store 가이드라인 1.2)
//
// 쓰는 법 (/salons 페이지):
//   import { UgcMenu, useBlockedSalons, visibleStyles } from "@/components/salon/ugc-menu"
//   const { blocked, block } = useBlockedSalons()
//   const shown = visibleStyles(styles, blocked)          // 차단한 미용실 · 금칙어 카드 빼기
//   <UgcMenu styleId={s.id} salonId={s.salon_id} salonName={s.salon_name} onBlock={block} />
//
// · 신고: 사유를 고르고 보내면 접수 확인 메시지를 보여 줍니다(/api/reports).
// · 차단: 그 미용실의 스타일이 바로 목록에서 사라집니다. 차단 목록은 이 기기에만 저장합니다.
// ============================================================================

import { useCallback, useEffect, useState } from "react"
import { MoreHorizontal } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useL } from "@/i18n/use-l"
import { isClean, REPORT_REASONS, type ReportReason } from "@/lib/ugc-filter"

const KEY = "stylepeek.blockedSalons"

function readBlocked(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "[]")
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []
  } catch { return [] }
}

export function useBlockedSalons() {
  const [blocked, setBlocked] = useState<string[]>([])
  useEffect(() => setBlocked(readBlocked()), [])
  const save = (next: string[]) => {
    setBlocked(next)
    try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* 저장 못 해도 이번 화면에서는 숨김 */ }
  }
  const block = useCallback((salonId: string) => save(Array.from(new Set([...readBlocked(), salonId]))), [])
  const unblock = useCallback((salonId: string) => save(readBlocked().filter((x) => x !== salonId)), [])
  return { blocked, block, unblock }
}

interface StyleLike { salon_id?: string | null; salonId?: string | null; name?: string | null; description?: string | null; tags?: string | null }

/** 차단한 미용실과 금칙어가 들어간 카드를 뺀 목록 */
export function visibleStyles<T extends StyleLike>(styles: T[], blocked: string[]): T[] {
  return styles.filter((s) => {
    const sid = s.salon_id ?? s.salonId ?? ""
    return !(sid && blocked.includes(sid)) && isClean(s.name, s.description, s.tags)
  })
}

const REASON_LABEL: Record<ReportReason, [string, string]> = {
  sexual: ["성적인 콘텐츠", "Sexual content"],
  violence: ["폭력적이거나 위험한 내용", "Violent or dangerous"],
  hate: ["혐오·괴롭힘", "Hate or harassment"],
  ip: ["저작권·상표 침해", "Copyright or trademark"],
  spam: ["스팸·사기", "Spam or scam"],
  other: ["기타", "Other"],
}

export function UgcMenu({ styleId, salonId, salonName, onBlock }: {
  styleId: string
  salonId: string
  salonName?: string
  onBlock: (salonId: string) => void
}) {
  const { L } = useL()
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<"menu" | "report" | "block" | "done">("menu")
  const [reason, setReason] = useState<ReportReason | null>(null)
  const [note, setNote] = useState("")
  const [sending, setSending] = useState(false)

  const close = () => { setOpen(false); setTimeout(() => { setMode("menu"); setReason(null); setNote("") }, 200) }

  async function sendReport() {
    if (!reason) return
    setSending(true)
    const r = await fetch("/api/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetType: "salon_style", targetId: styleId, salonId, reason, note: note.trim() || undefined }),
    }).then((x) => x.json()).catch(() => null)
    setSending(false)
    if (r?.success) setMode("done")
    else toast.error(L("신고를 보내지 못했어요. 잠시 뒤 다시 해 주세요", "Could not send the report. Please try again"))
  }

  function doBlock() {
    onBlock(salonId)
    close()
    toast.success(L("이 미용실을 차단했어요. 이제 이 미용실의 스타일은 보이지 않아요", "Salon blocked. You won't see its styles any more"))
  }

  const name = salonName || L("이 미용실", "this salon")

  return (
    <>
      <button
        type="button"
        aria-label={L("더 보기", "More")}
        className="rounded-full p-1.5 hover:bg-black/5"
        onClick={(e) => { e.stopPropagation(); setOpen(true) }}
      >
        <MoreHorizontal className="h-5 w-5" />
      </button>
      <Dialog open={open} onOpenChange={(v) => (v ? setOpen(true) : close())}>
        <DialogContent className="max-w-sm" onClick={(e) => e.stopPropagation()}>
          {mode === "menu" && (
            <>
              <DialogHeader>
                <DialogTitle>{name}</DialogTitle>
                <DialogDescription className="sr-only">{L("신고 또는 차단", "Report or block")}</DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-2">
                <Button variant="outline" onClick={() => setMode("report")}>{L("이 스타일 신고하기", "Report this style")}</Button>
                <Button variant="destructive" onClick={() => setMode("block")}>{L("이 미용실 차단하기", "Block this salon")}</Button>
              </div>
            </>
          )}
          {mode === "report" && (
            <>
              <DialogHeader>
                <DialogTitle>{L("신고 사유", "Why are you reporting this?")}</DialogTitle>
                <DialogDescription>{L("운영팀이 24시간 안에 확인하고 조치해요", "Our team reviews every report within 24 hours")}</DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-1">
                {REPORT_REASONS.map((r) => (
                  <label key={r} className="flex cursor-pointer items-center gap-2 rounded-md p-2 hover:bg-black/5">
                    <input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} />
                    {L(...REASON_LABEL[r])}
                  </label>
                ))}
                <textarea
                  className="mt-2 w-full rounded-md border p-2 text-sm"
                  rows={3}
                  maxLength={500}
                  placeholder={L("더 알려 줄 내용이 있으면 적어 주세요(선택)", "Anything else we should know? (optional)")}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setMode("menu")}>{L("뒤로", "Back")}</Button>
                <Button disabled={!reason || sending} onClick={sendReport}>{sending ? L("보내는 중…", "Sending…") : L("신고하기", "Submit report")}</Button>
              </div>
            </>
          )}
          {mode === "done" && (
            <>
              <DialogHeader>
                <DialogTitle>{L("신고가 접수됐어요", "Report received")}</DialogTitle>
                <DialogDescription>
                  {L("알려 주셔서 고마워요. 운영팀이 24시간 안에 확인하고, 규정을 어긴 콘텐츠는 삭제하고 올린 미용실은 이용을 제한해요.",
                    "Thanks for letting us know. We review reports within 24 hours, remove content that breaks our rules and restrict the salon that posted it.")}
                </DialogDescription>
              </DialogHeader>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setMode("block")}>{L("이 미용실도 차단", "Also block this salon")}</Button>
                <Button onClick={close}>{L("확인", "OK")}</Button>
              </div>
            </>
          )}
          {mode === "block" && (
            <>
              <DialogHeader>
                <DialogTitle>{L(`${name}을(를) 차단할까요?`, `Block ${name}?`)}</DialogTitle>
                <DialogDescription>
                  {L("차단하면 이 미용실의 스타일이 지도와 목록에서 모두 사라져요. 차단은 이 기기에 저장돼요.",
                    "You won't see any of this salon's styles on the map or in lists. The block is saved on this device.")}
                </DialogDescription>
              </DialogHeader>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={close}>{L("취소", "Cancel")}</Button>
                <Button variant="destructive" onClick={doBlock}>{L("차단", "Block")}</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

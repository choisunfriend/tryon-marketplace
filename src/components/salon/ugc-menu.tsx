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
//
// (2026-12-18) 의상(상품)도 신고 · 신고는 로그인한 손님만
//   <UgcMenu targetType="product" targetId={p.id} title={p.name} />          // 의상: 신고만 (차단 없음)
//   <UgcMenu styleId={s.id} salonId={...} salonName={...} onBlock={block} />  // 헤어: 신고 + 미용실 차단
//   로그인 안 돼 있으면 「신고하기」를 누를 때 로그인 창이 뜨고, 로그인이 끝나면 신고 화면으로 이어집니다.
// ============================================================================

import { useCallback, useEffect, useState } from "react"
import { Flag, MoreHorizontal } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useL } from "@/i18n/use-l"
import { isClean, REPORT_REASONS, type ReportReason } from "@/lib/ugc-filter"
import { useRequireLogin } from "@/components/auth/login-prompt"
import { useCustomer } from "@/store/customer"

const KEY = "stylepeek.blockedSalons"

function readBlocked(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "[]")
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []
  } catch { return [] }
}

// (2026-12-18) 차단한 미용실 이름도 같이 저장 — 「차단 목록」에서 이름으로 보여 주고 해제
const NAMES_KEY = "stylepeek.blockedSalonNames"
function readNames(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(NAMES_KEY) || "{}")
    return v && typeof v === "object" && !Array.isArray(v) ? v : {}
  } catch { return {} }
}

export function useBlockedSalons() {
  const [blocked, setBlocked] = useState<string[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  useEffect(() => { setBlocked(readBlocked()); setNames(readNames()) }, [])
  const save = (next: string[], nextNames: Record<string, string>) => {
    setBlocked(next)
    setNames(nextNames)
    try {
      localStorage.setItem(KEY, JSON.stringify(next))
      localStorage.setItem(NAMES_KEY, JSON.stringify(nextNames))
    } catch { /* 저장 못 해도 이번 화면에서는 숨김 */ }
  }
  const block = useCallback((salonId: string, name?: string) => {
    const n = readNames()
    if (name) n[salonId] = name.slice(0, 80)
    save(Array.from(new Set([...readBlocked(), salonId])), n)
  }, [])
  const unblock = useCallback((salonId: string) => {
    const n = readNames()
    delete n[salonId]
    save(readBlocked().filter((x) => x !== salonId), n)
  }, [])
  return { blocked, names, block, unblock }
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

export function UgcMenu(props: {
  /** 헤어(미용실 스타일) */
  styleId?: string
  salonId?: string
  salonName?: string
  onBlock?: (salonId: string, salonName?: string) => void
  /** 의상 등 다른 대상 — 주면 styleId 대신 씀 */
  targetType?: "salon_style" | "product"
  targetId?: string
  title?: string
  /** "icon"(⋯ 버튼) · "link"(깃발 + 「신고」 글자, 상품 페이지용) */
  variant?: "icon" | "link"
}) {
  const { salonId, salonName, onBlock, variant = "icon" } = props
  const targetType = props.targetType ?? "salon_style"
  const targetId = props.targetId ?? props.styleId ?? ""
  const canBlock = targetType === "salon_style" && !!salonId && !!onBlock
  const requireLogin = useRequireLogin()
  const api = useCustomer((s) => s.api)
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
    const r = await api("/api/reports", {
      method: "POST",
      body: JSON.stringify({ targetType, targetId, reason, note: note.trim() || undefined }),
    })
    setSending(false)
    if (r.ok && r.data.success) setMode("done")
    else if (r.status === 401) { close(); requireLogin(() => { setMode("report"); setOpen(true) }, L("신고하려면 로그인해 주세요", "Sign in to report")) }
    else toast.error(r.data.error || L("신고를 보내지 못했어요. 잠시 뒤 다시 해 주세요", "Could not send the report. Please try again"))
  }

  // 신고는 로그인한 손님만 — 로그인 창이 뜨고, 끝나면 신고 화면으로 이어짐
  const startReport = () => requireLogin(() => { setMode("report"); setOpen(true) }, L("신고하려면 로그인해 주세요", "Sign in to report"))

  function doBlock() {
    if (!salonId || !onBlock) return
    onBlock(salonId, salonName)
    close()
    toast.success(L("이 미용실을 차단했어요. 이제 이 미용실의 스타일은 보이지 않아요", "Salon blocked. You won't see its styles any more"))
  }

  const name = salonName || L("이 미용실", "this salon")
  const heading = targetType === "product" ? (props.title || L("이 의상", "This item")) : name
  const reportLabel = targetType === "product" ? L("이 의상 신고하기", "Report this item") : L("이 스타일 신고하기", "Report this style")

  return (
    <>
      {variant === "link" ? (
        <button
          type="button"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-2 hover:underline"
          onClick={(e) => { e.stopPropagation(); startReport() }}
        >
          <Flag className="h-3.5 w-3.5" /> {L("신고", "Report")}
        </button>
      ) : (
        <button
          type="button"
          aria-label={L("더 보기", "More")}
          className="rounded-full p-1.5 hover:bg-black/5"
          onClick={(e) => { e.stopPropagation(); if (canBlock) setOpen(true); else startReport() }}
        >
          <MoreHorizontal className="h-5 w-5" />
        </button>
      )}
      <Dialog open={open} onOpenChange={(v) => (v ? setOpen(true) : close())}>
        <DialogContent className="max-w-sm" onClick={(e) => e.stopPropagation()}>
          {mode === "menu" && (
            <>
              <DialogHeader>
                <DialogTitle>{heading}</DialogTitle>
                <DialogDescription className="sr-only">{L("신고 또는 차단", "Report or block")}</DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-2">
                <Button variant="outline" onClick={() => { setOpen(false); startReport() }}>{reportLabel}</Button>
                {canBlock && <Button variant="destructive" onClick={() => setMode("block")}>{L("이 미용실 차단하기", "Block this salon")}</Button>}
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
                <Button variant="ghost" onClick={() => (canBlock ? setMode("menu") : close())}>{canBlock ? L("뒤로", "Back") : L("취소", "Cancel")}</Button>
                <Button disabled={!reason || sending} onClick={sendReport}>{sending ? L("보내는 중…", "Sending…") : L("신고하기", "Submit report")}</Button>
              </div>
            </>
          )}
          {mode === "done" && (
            <>
              <DialogHeader>
                <DialogTitle>{L("신고가 접수됐어요", "Report received")}</DialogTitle>
                <DialogDescription>
                  {L("알려 주셔서 고마워요. 운영팀이 24시간 안에 확인하고, 규정을 어긴 콘텐츠는 삭제하고 올린 입점사는 이용을 제한해요.",
                    "Thanks for letting us know. We review reports within 24 hours, remove content that breaks our rules and restrict the seller that posted it.")}
                </DialogDescription>
              </DialogHeader>
              <div className="flex justify-end gap-2">
                {canBlock && <Button variant="outline" onClick={() => setMode("block")}>{L("이 미용실도 차단", "Also block this salon")}</Button>}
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

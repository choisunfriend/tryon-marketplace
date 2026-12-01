import { NextResponse } from "next/server"
import { fail, noStore, requireAdmin } from "@/lib/admin-guard"
import { reviewStore } from "@/lib/stores-db"
import { pushToStore } from "@/lib/push"
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"

// (2026-11-01) 입점 심사 — 플랫폼 운영자 전용
//   POST { decision: "approve" | "reject", note? }
//   승인 → 영업 시작(active) · 거절 → 사유가 신청자 로그인 화면에 보임
type Ctx = { params: Promise<{ id: string }> }

async function handlePOST(request: Request, ctx: Ctx) {
  const g = await requireAdmin(request, { write: true, platform: true })
  if ("err" in g) return g.err
  const { id } = await ctx.params
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return fail(bi("잘못된 id", "Invalid id"))
  let body: { decision?: unknown; note?: unknown }
  try {
    body = await request.json()
  } catch {
    return fail(bi("JSON 형식이 아닙니다", "Not valid JSON"))
  }
  const decision = body.decision === "approve" ? "approve" : body.decision === "reject" ? "reject" : null
  if (!decision) return fail(bi("decision 은 approve 또는 reject", "decision must be approve or reject"))
  const note = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 500) : null
  if (decision === "reject" && !note) return fail(bi("거절 사유를 적어 주세요 (신청자에게 보입니다)", "Please write a reason for rejecting (the applicant will see it)"))
  const store = await reviewStore(g.db, id, decision, note)
  if (!store) return fail(bi("심사할 수 있는 신청이 아닙니다 (이미 처리됨)", "This application can't be reviewed (already handled)"), 409)
  // (2026-12-01) 판매자 앱으로 결과 알림 (앱 없거나 FCM 설정 전이면 그냥 넘어감)
  await pushToStore(g.db, store.id, decision === "approve"
    ? { title: "입점 승인 · Approved", body: `${store.name} 입점이 승인되었습니다. 이제 로그인해 미용실·상품을 올릴 수 있어요. / Your store is approved.`, data: { kind: "review", decision } }
    : { title: "입점 신청 결과 · Application result", body: `${store.name} 입점이 승인되지 않았습니다${note ? ` — ${note}` : ""}`, data: { kind: "review", decision } })
  return NextResponse.json({ success: true, store }, { headers: noStore })
}

export const POST = withLang(handlePOST)

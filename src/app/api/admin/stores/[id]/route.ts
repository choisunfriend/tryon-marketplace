import { NextResponse } from "next/server"
import { fail, noStore, requireAdmin } from "@/lib/admin-guard"
import { getStore, STORE_STATUSES, updateStore, type StoreStatus } from "@/lib/stores-db"
import { eraseRejectedStore } from "@/lib/store-withdraw"
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"

// (2026-11-01) 입점사 수정 — 플랫폼 운영자 전용
//   PATCH { name?, status?, commission_rate?, is_demo? }   status: pending | active | suspended
//   is_demo: true = 샘플 입점사(상품 페이지에 「샘플 상품 · 구매 불가」)
//   suspended 로 바꾸면 그 입점사 계정의 다음 요청부터 바로 막힘(admin-guard)

type Ctx = { params: Promise<{ id: string }> }

async function handlePATCH(request: Request, ctx: Ctx) {
  const g = await requireAdmin(request, { write: true, platform: true })
  if ("err" in g) return g.err
  const { id } = await ctx.params
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return fail(bi("잘못된 id", "Invalid id"))
  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return fail(bi("JSON 형식이 아닙니다", "Not valid JSON"))
  }
  const input: { name?: string; status?: StoreStatus; commission_rate?: number; is_demo?: boolean } = {}
  if ("name" in body) {
    const n = String(body.name ?? "").trim()
    if (!n || n.length > 80) return fail(bi("이름은 1~80자", "Name must be 1–80 characters"))
    input.name = n
  }
  if ("status" in body) {
    if (!STORE_STATUSES.includes(body.status as StoreStatus)) return fail(bi("status 값이 올바르지 않습니다", "Invalid status"))
    input.status = body.status as StoreStatus
  }
  if ("commission_rate" in body) {
    const r = Number(body.commission_rate)
    if (!Number.isFinite(r) || r < 0 || r > 1) return fail(bi("수수료는 0~1 (예: 0.1 = 10%)", "Commission must be 0–1 (e.g. 0.1 = 10%)"))
    input.commission_rate = r
  }
  if ("is_demo" in body) {
    if (typeof body.is_demo !== "boolean") return fail(bi("is_demo 는 true/false", "is_demo must be true or false"))
    input.is_demo = body.is_demo
  }
  try {
    const store = await updateStore(g.db, id, input)
    if (!store) return fail(bi("입점사가 없습니다", "Store not found"), 404)
    return NextResponse.json({ success: true, store }, { headers: noStore })
  } catch (e) {
    return fail(e instanceof Error ? e.message : bi("수정하지 못했습니다", "Couldn't update"), 500)
  }
}

// (2026-12-26) DELETE — 거절된 신청의 정보 지우기 (거절된 것만)
async function handleDELETE(request: Request, ctx: Ctx) {
  const g = await requireAdmin(request, { write: true, platform: true })
  if ("err" in g) return g.err
  const { id } = await ctx.params
  const store = /^[A-Za-z0-9_-]{1,80}$/.test(id) ? await getStore(g.db, id) : null
  if (!store) return fail(bi("입점사가 없습니다", "Store not found"), 404)
  if (store.review_status !== "rejected") return fail(bi("거절된 신청만 지울 수 있습니다", "Only rejected applications can be erased"), 409)
  try {
    await eraseRejectedStore(g.db, id)
  } catch (e) {
    console.error("[admin/stores] erase failed", e)
    return fail(bi("지우지 못했습니다", "Couldn't erase"), 500)
  }
  return NextResponse.json({ success: true }, { headers: noStore })
}

export const PATCH = withLang(handlePATCH)
export const DELETE = withLang(handleDELETE)

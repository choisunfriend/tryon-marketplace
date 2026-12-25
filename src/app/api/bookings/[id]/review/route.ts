// /api/bookings/{id}/review  (2026-12-26) 내 예약의 규격 평가 (로그인 필수)
//   GET → { success, review | null }   PUT body = 평가 항목(src/lib/service-reviews.ts)   DELETE → 지우기
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"
import { cfail, cjson, clientInfo, overCustomerLimit, preflight, readJson, requireCustomer } from "@/lib/customer-auth"
import { canReview, deleteReview, getReview, myBooking, parseReview, saveReview } from "@/lib/service-reviews"

type Ctx = { params: Promise<{ id: string }> }

async function handle(request: Request, ctx: Ctx) {
  const g = await requireCustomer(request)
  if ("err" in g) return g.err
  const { id } = await ctx.params
  const notFound = () => cfail(request, bi("예약을 찾을 수 없습니다", "Booking not found"), 404)
  if (!/^[0-9a-f-]{36}$/.test(id)) return notFound()
  const write = request.method !== "GET"
  if (write && (await overCustomerLimit(`review:${clientInfo(request).ip}`))) return cfail(request, bi("요청이 너무 많습니다. 잠시 뒤 다시 해 주세요", "Too many requests. Try again shortly"), 429)
  try {
    const b = await myBooking(g.db, id, g.customer.id)
    if (!b) return notFound()
    if (request.method === "GET") return cjson(request, { success: true, review: await getReview(g.db, id) })
    if (request.method === "DELETE") {
      await deleteReview(g.db, id)
      return cjson(request, { success: true })
    }
    if (!canReview(b)) return cfail(request, bi("방문한 뒤 90일 안에 평가할 수 있어요", "You can review within 90 days after your visit"), 403)
    const review = parseReview(await readJson(request))
    if (!review) return cfail(request, bi("빠진 항목이 있어요", "Some answers are missing"))
    await saveReview(g.db, b, review)
    return cjson(request, { success: true })
  } catch {
    return cfail(request, bi("평가를 처리하지 못했습니다 — migrations/0020_service_reviews.sql 을 실행했는지 확인하세요", "Couldn't process the review — check that migrations/0020_service_reviews.sql was run"), 503)
  }
}

export const GET = withLang(handle)
export const PUT = withLang(handle)
export const DELETE = withLang(handle)
export const OPTIONS = (request: Request) => preflight(request)

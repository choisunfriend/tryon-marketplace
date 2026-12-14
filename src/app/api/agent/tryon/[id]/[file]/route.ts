// ============================================================================
// (2026-12-14) 입어보기 결과 넘기기 — 손님 폰(앱)이 그린 그림·영상을 받아, 저장하지 않고 에이전트에게 바로
// ============================================================================
//   POST /api/agent/tryon/<job_id>/<file>?t=<preview_url 의 mt>   본문 = 파일 그대로
//        file: card.jpg | card.webp (≤1.5MB) · clip.mp4 | clip.webm (≤12MB, deliver_to=chat 이면 안 받음)
//        앱 주소(capacitor://localhost · 웹 앱)에서만 CORS 허용
//   → 그 작업을 만든 에이전트가 등록한 받는 주소로 서명 붙여 POST (src/lib/agent-gateway.ts relayTryonMedia)
//   R2·DB 어디에도 결과물을 남기지 않음 — "보냈다/실패" 상태만 작업에 적음. 내려받는 GET 없음.
// ============================================================================
import { getProductsDb } from "@/lib/products-db"
import { corsHeaders as appCors } from "@/lib/customer-auth"
import { relayTryonMedia, DeliveryError, TRYON_MEDIA, TRYON_JOB_RE } from "@/lib/agent-gateway"

function bad(status: number, msg: string, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify({ error: msg }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra },
  })
}

export async function OPTIONS(request: Request) {
  return new Response(null, { status: 204, headers: { ...appCors(request), "Access-Control-Allow-Headers": "Content-Type" } })
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string; file: string }> }) {
  const { id, file } = await params
  const cors = appCors(request)
  if (!TRYON_JOB_RE.test(id) || !TRYON_MEDIA.files[file]) return bad(404, "Not found", cors)
  const len = Number(request.headers.get("content-length") || "0")
  if (len > TRYON_MEDIA.files[file].max) return bad(413, "File too large", cors)
  const token = new URL(request.url).searchParams.get("t") || ""
  const db = await getProductsDb()
  if (!db) return bad(503, "Database unavailable", cors)
  try {
    const body = await request.arrayBuffer()
    const out = await relayTryonMedia(db, id, file, token, request.headers.get("content-type") || "", body)
    return new Response(JSON.stringify({ ok: true, delivery: out.delivery }), {
      status: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...cors },
    })
  } catch (e) {
    if (e instanceof DeliveryError) return bad(e.code, e.message, cors)
    return bad(400, e instanceof Error ? e.message : String(e), cors)
  }
}

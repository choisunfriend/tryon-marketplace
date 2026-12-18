// POST /api/reports  손님 신고 접수 — App Store 가이드라인 1.2
//   (2026-12-17) 처음 만듦
//   (2026-12-18) 로그인한 손님(회원)만 · 의상(상품)도 신고 · 신고 대상을 올린 입점사를 서버가 직접 찾아 저장
//
//   헤더  Authorization: Bearer gy_…   (쇼핑몰 로그인 토큰)
//   body { targetType: "salon_style" | "salon" | "product", targetId, reason, note? }
//   → { success, id }
//
//   · 사진·파일은 받지 않습니다(대상 id · 사유 · 메모 500자만).
//   · 같은 손님이 같은 대상을 다시 신고하면 새로 쌓지 않고 처음 접수 번호를 돌려줍니다.
//   · 서로 다른 손님 AUTO_HIDE_REPORTS 명이 신고하거나 "성적인 콘텐츠" 신고가 1건이라도 들어오면
//     운영자 확인 전이라도 바로 숨깁니다(앱·웹 모두).
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"
import { cfail, cjson, clientInfo, overCustomerLimit, preflight, readJson, requireCustomer } from "@/lib/customer-auth"
import { AUTO_HIDE_REPORTS, REPORT_REASONS } from "@/lib/ugc-filter"
import { REPORT_TARGETS, resolveTarget, setTargetStatus, type ReportTarget } from "@/lib/ugc-server"

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/

async function handlePOST(request: Request) {
  const info = clientInfo(request)
  if (await overCustomerLimit(`report:${info.ip}`)) return cfail(request, bi("요청이 너무 많습니다. 잠시 뒤 다시 해 주세요", "Too many requests. Try again shortly"), 429)

  const auth = await requireCustomer(request)
  if ("err" in auth) return auth.err
  if (auth.customer.kind !== "member") return cfail(request, bi("로그인한 뒤 신고할 수 있습니다", "Please sign in to report"), 401)
  const db = auth.db

  const body = await readJson(request)
  if (!body) return cfail(request, bi("JSON 형식이 아닙니다", "Not valid JSON"))
  const targetType = String(body.targetType ?? "") as ReportTarget
  const targetId = String(body.targetId ?? "")
  const reason = String(body.reason ?? "")
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) || null : null
  if (!REPORT_TARGETS.includes(targetType) || !ID_RE.test(targetId) || !(REPORT_REASONS as readonly string[]).includes(reason)) {
    return cfail(request, bi("신고 내용이 올바르지 않습니다", "Invalid report"))
  }

  try {
    const owner = await resolveTarget(db, targetType, targetId)
    if (!owner) return cfail(request, bi("신고할 콘텐츠를 찾을 수 없습니다", "Content not found"), 404)

    const reporter = auth.customer.id
    const dup = await db.prepare(
      `SELECT id FROM ugc_reports WHERE reporter = ? AND target_type = ? AND target_id = ? AND status = 'open' LIMIT 1`
    ).bind(reporter, targetType, targetId).first<{ id: string }>()
    if (dup) return cjson(request, { success: true, id: dup.id })

    const id = crypto.randomUUID()
    await db.prepare(
      `INSERT INTO ugc_reports (id, target_type, target_id, salon_id, store_id, reason, note, reporter) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, targetType, targetId, owner.salonId, owner.storeId, reason, note, reporter).run()

    const n = await db.prepare(
      `SELECT COUNT(DISTINCT reporter) AS n FROM ugc_reports WHERE target_type = ? AND target_id = ? AND status = 'open'`
    ).bind(targetType, targetId).first<{ n: number }>()
    if ((n?.n ?? 0) >= AUTO_HIDE_REPORTS || reason === "sexual") {
      const ins = await db.prepare(
        `INSERT OR IGNORE INTO ugc_hidden (target_type, target_id, reason) VALUES (?, ?, 'auto_reports')`
      ).bind(targetType, targetId).run()
      if (ins.meta?.changes) await setTargetStatus(db, targetType, targetId, "hidden")
    }
    return cjson(request, { success: true, id })
  } catch {
    return cfail(request, bi("migrations/0010_ugc_safety.sql · 0019_ugc_reports_login.sql 을 실행하세요", "Run migrations 0010 and 0019"), 500)
  }
}

export const POST = withLang(handlePOST)
export const OPTIONS = (request: Request) => preflight(request)

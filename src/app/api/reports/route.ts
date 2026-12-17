// POST /api/reports  (2026-12-17) 손님 신고 접수 — App Store 가이드라인 1.2
//   body { targetType: "salon_style" | "salon", targetId, salonId?, reason, note? }
//   → { success, id }
//   로그인 없이 보낼 수 있고, 사진·개인정보는 받지 않습니다. 신고자는 IP 해시로만 구분합니다.
//   서로 다른 신고자가 AUTO_HIDE_REPORTS 번 신고하면 운영자 확인 전이라도 바로 숨깁니다.
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"
import { cfail, cjson, clientInfo, customerDb, overCustomerLimit, preflight, readJson } from "@/lib/customer-auth"
import { AUTO_HIDE_REPORTS, REPORT_REASONS } from "@/lib/ugc-filter"

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/
const TYPES = ["salon_style", "salon"] as const

async function hashIp(ip: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("ugc-report:" + ip))
  return btoa(String.fromCharCode(...new Uint8Array(buf))).slice(0, 22)
}

async function handlePOST(request: Request) {
  const info = clientInfo(request)
  if (await overCustomerLimit(`report:${info.ip}`)) return cfail(request, bi("요청이 너무 많습니다. 잠시 뒤 다시 해 주세요", "Too many requests. Try again shortly"), 429)
  const body = await readJson(request)
  if (!body) return cfail(request, bi("JSON 형식이 아닙니다", "Not valid JSON"))

  const targetType = String(body.targetType ?? "")
  const targetId = String(body.targetId ?? "")
  const salonId = body.salonId == null ? null : String(body.salonId)
  const reason = String(body.reason ?? "")
  const note = typeof body.note === "string" ? body.note.slice(0, 500) : null
  if (!(TYPES as readonly string[]).includes(targetType) || !ID_RE.test(targetId) || (salonId && !ID_RE.test(salonId))
    || !(REPORT_REASONS as readonly string[]).includes(reason)) {
    return cfail(request, bi("신고 내용이 올바르지 않습니다", "Invalid report"))
  }

  const d = await customerDb(request)
  if ("err" in d) return d.err
  const reporter = await hashIp(info.ip || "unknown")
  const id = crypto.randomUUID()
  try {
    await d.db.prepare(
      `INSERT INTO ugc_reports (id, target_type, target_id, salon_id, reason, note, reporter) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, targetType, targetId, salonId, reason, note, reporter).run()

    const n = await d.db.prepare(
      `SELECT COUNT(DISTINCT reporter) AS n FROM ugc_reports WHERE target_type = ? AND target_id = ? AND status = 'open'`
    ).bind(targetType, targetId).first<{ n: number }>()
    // 성적인 콘텐츠 신고는 1건만으로도 운영자 확인 전까지 숨깁니다.
    if ((n?.n ?? 0) >= AUTO_HIDE_REPORTS || reason === "sexual") {
      await d.db.prepare(
        `INSERT OR IGNORE INTO ugc_hidden (target_type, target_id, reason) VALUES (?, ?, 'auto_reports')`
      ).bind(targetType, targetId).run()
    }
  } catch {
    return cfail(request, bi("migrations/0010_ugc_safety.sql 을 실행하세요", "Run migrations/0010_ugc_safety.sql"), 500)
  }
  return cjson(request, { success: true, id })
}

export const POST = withLang(handlePOST)
export const OPTIONS = (request: Request) => preflight(request)

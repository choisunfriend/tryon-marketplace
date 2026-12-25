// ============================================================================
// (2026-12-26) 규격 평가 — 저장 · 에이전트용 요약
//   · 정해진 코드만 받음(자유 글 없음) — 개인정보·에이전트를 속이는 문장이 들어올 수 없음
//   · 예약한 손님만, 예약당 한 번(다시 내면 덮어씀)
//   · MIN_N 명 미만이면 숫자를 내보내지 않음. 같은 손님의 여러 평가는 가장 최근 것 하나만 셈
// 표 구조: migrations/0020_service_reviews.sql
// ============================================================================
import type { D1Database } from "@/lib/products-db"

export const FORM_VERSION = 1
export const MIN_N = 5
export const REVIEW_DAYS = 90 // 방문일 뒤 이 기간 안에만 쓰고 고칠 수 있음

export const REVIEW_FIELDS = {
  preview_match: ["similar", "slightly_different", "very_different", "not_used"],
  communication: ["good", "ok", "poor"],
  price: ["as_quoted", "extra_told", "extra_not_told"],
  hair_type: ["straight", "wavy", "curly", "unknown"],
  thickness: ["fine", "medium", "coarse", "unknown"],
  density: ["low", "medium", "high", "unknown"],
} as const
export const UPKEEP = ["easy", "ok", "hard"] as const
export const ISSUES = ["too_short", "too_long", "volume", "color", "damage", "waiting", "other"] as const

type FieldKey = keyof typeof REVIEW_FIELDS
export type Review = Record<FieldKey, string> & { satisfaction: number; upkeep: string | null; issues: string[] }
export interface HairProfile { hair_type?: string; thickness?: string; density?: string }
const TRAITS = ["hair_type", "thickness", "density"] as const
type Trait = (typeof TRAITS)[number]

const has = (list: readonly string[], v: unknown): v is string => typeof v === "string" && list.includes(v)

export function parseReview(body: Record<string, unknown> | null): Review | null {
  if (!body) return null
  const out = {} as Review
  for (const k of Object.keys(REVIEW_FIELDS) as FieldKey[]) {
    const v = body[k]
    if (!has(REVIEW_FIELDS[k], v)) return null
    out[k] = v
  }
  const s = body.satisfaction
  if (typeof s !== "number" || !Number.isInteger(s) || s < 1 || s > 5) return null
  out.satisfaction = s
  if (body.upkeep != null && !has(UPKEEP, body.upkeep)) return null
  out.upkeep = (body.upkeep as string | undefined) ?? null
  const issues = body.issues ?? []
  if (!Array.isArray(issues) || issues.length > ISSUES.length || !issues.every((x) => has(ISSUES, x))) return null
  out.issues = Array.from(new Set(issues as string[]))
  return out
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** 다녀온 예약인지. 미용실이 「방문 완료」를 안 눌러도 확정된 예약의 날짜가 지나면 쓸 수 있음.
 *  날짜는 미용실 현지 시각이라, 어느 시간대에서도 지난 날짜가 되도록 12시간 여유를 둠 */
export function visited(b: { status: string; date: string }, now = Date.now()): boolean {
  return b.status === "done" || (b.status === "confirmed" && b.date < day(now - 12 * 3600_000))
}
/** 쓰고 고치는 것은 90일 안에만. 보기·지우기는 기간 제한 없음 */
export function canReview(b: { status: string; date: string }, now = Date.now()): boolean {
  return visited(b, now) && b.date >= day(now - REVIEW_DAYS * 86400_000)
}

export interface ReviewBooking { id: string; salon_id: string; style_id: string | null; status: string; date: string }
/** 내 예약만. 예시(데모) 미용실은 제외 */
export async function myBooking(db: D1Database, id: string, customerId: string): Promise<ReviewBooking | null> {
  return db
    .prepare(
      `SELECT b.id, b.salon_id, b.style_id, b.status, b.date FROM salon_bookings b JOIN salons sa ON sa.id = b.salon_id
        WHERE b.id = ? AND b.customer_id = ? AND sa.is_demo = 0`
    )
    .bind(id, customerId)
    .first<ReviewBooking>()
}

export async function getReview(db: D1Database, bookingId: string): Promise<Review | null> {
  const r = await db
    .prepare(`SELECT preview_match, satisfaction, communication, price, hair_type, thickness, density, upkeep, issues FROM service_reviews WHERE booking_id = ?`)
    .bind(bookingId)
    .first<Omit<Review, "issues"> & { issues: string }>()
  return r ? ({ ...r, issues: JSON.parse(r.issues) } as Review) : null
}

export async function saveReview(db: D1Database, b: ReviewBooking, r: Review): Promise<void> {
  const now = new Date().toISOString()
  await db
    .prepare(
      `INSERT INTO service_reviews (booking_id, salon_id, style_id, form_version, preview_match, satisfaction, communication, price,
                                    hair_type, thickness, density, upkeep, issues, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(booking_id) DO UPDATE SET form_version = excluded.form_version, preview_match = excluded.preview_match,
         satisfaction = excluded.satisfaction, communication = excluded.communication, price = excluded.price, hair_type = excluded.hair_type,
         thickness = excluded.thickness, density = excluded.density, upkeep = excluded.upkeep, issues = excluded.issues, updated_at = excluded.updated_at`
    )
    .bind(b.id, b.salon_id, b.style_id, FORM_VERSION, r.preview_match, r.satisfaction, r.communication, r.price,
      r.hair_type, r.thickness, r.density, r.upkeep, JSON.stringify(r.issues), now, now)
    .run()
}

export async function deleteReview(db: D1Database, bookingId: string): Promise<void> {
  await db.prepare(`DELETE FROM service_reviews WHERE booking_id = ?`).bind(bookingId).run()
}

// ---------------------------------------------------------------------------
// 에이전트가 읽는 모양
// ---------------------------------------------------------------------------
type Row = Omit<Review, "issues"> & { booking_id: string; salon_id: string; style_id: string | null; issues: string; who: string }

export interface FeedbackSummary {
  count: number
  satisfaction_avg: number
  preview_match: { similar: number; slightly_different: number; very_different: number; not_used: number }
  communication: { good: number; ok: number; poor: number }
  price: { as_quoted: number; extra_told: number; extra_not_told: number }
  upkeep: { easy: number; ok: number; hard: number }
  common_issues: string[]
}
export interface AgentFeedback {
  source: "verified_bookings"
  /** 이 스타일의 평가. MIN_N 명 미만이면 null. matched_on = 손님 모발과 실제로 맞춘 조건 */
  style: (FeedbackSummary & { matched_on: Trait[] }) | null
  /** 그 미용실 전체의 평가(스타일 평가가 모자랄 때 참고). MIN_N 명 미만이면 null */
  salon: FeedbackSummary | null
}

/** 같은 손님은 가장 최근 평가 하나만 (rows 는 최근 순) */
function perPerson(rows: Row[]): Row[] {
  const seen = new Set<string>()
  return rows.filter((r) => !seen.has(r.who) && seen.add(r.who))
}

function summarize(rows: Row[]): FeedbackSummary {
  const count = <K extends string>(field: keyof Row, keys: readonly K[]) =>
    Object.fromEntries(keys.map((k) => [k, rows.filter((r) => r[field] === k).length])) as Record<K, number>
  const issues = new Map<string, number>()
  for (const r of rows) for (const i of JSON.parse(r.issues) as string[]) issues.set(i, (issues.get(i) ?? 0) + 1)
  return {
    count: rows.length,
    satisfaction_avg: Math.round((rows.reduce((a, r) => a + r.satisfaction, 0) / rows.length) * 10) / 10,
    preview_match: count("preview_match", REVIEW_FIELDS.preview_match),
    communication: count("communication", REVIEW_FIELDS.communication),
    price: count("price", REVIEW_FIELDS.price),
    upkeep: count("upkeep", UPKEEP),
    common_issues: Array.from(issues).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k),
  }
}

/** 에이전트가 준 모발 조건 — 틀린 값은 무시 */
export function parseProfile(args: Record<string, unknown>): HairProfile {
  const p: HairProfile = {}
  for (const t of TRAITS) if (args[t] !== "unknown" && has(REVIEW_FIELDS[t], args[t])) p[t] = args[t] as string
  return p
}

/** 맞는 평가가 모자라면 숱 → 굵기 → 모질 순으로 조건을 풂 */
function matchTraits(rows: Row[], p: HairProfile): { rows: Row[]; on: Trait[] } | null {
  const on = TRAITS.filter((t) => p[t])
  for (;;) {
    const hit = perPerson(rows.filter((r) => on.every((t) => r[t] === p[t])))
    if (hit.length >= MIN_N) return { rows: hit, on: [...on] }
    if (!on.length) return null
    on.pop()
  }
}

/** 스타일마다 요약. 표가 아직 없거나 읽기에 실패하면 빈 값 — 검색은 계속 됨 */
export async function feedbackFor(db: D1Database, items: { style_id: string; salon_id: string }[], profile: HairProfile): Promise<Map<string, AgentFeedback>> {
  const out = new Map<string, AgentFeedback>()
  if (!items.length) return out
  let rows: Row[] = []
  try {
    const salons = Array.from(new Set(items.map((i) => i.salon_id)))
    const r = await db
      .prepare(
        `SELECT r.*, COALESCE(b.customer_id, r.booking_id) AS who
           FROM service_reviews r LEFT JOIN salon_bookings b ON b.id = r.booking_id
          WHERE r.form_version = ? AND r.salon_id IN (SELECT value FROM json_each(?))
          ORDER BY r.created_at DESC`
      )
      .bind(FORM_VERSION, JSON.stringify(salons))
      .all<Row>()
    rows = r.results ?? []
  } catch {
    rows = []
  }
  const salonSummary = new Map<string, FeedbackSummary | null>()
  for (const { style_id, salon_id } of items) {
    if (!salonSummary.has(salon_id)) {
      const all = perPerson(rows.filter((r) => r.salon_id === salon_id))
      salonSummary.set(salon_id, all.length >= MIN_N ? summarize(all) : null)
    }
    const m = matchTraits(rows.filter((r) => r.style_id === style_id), profile)
    out.set(style_id, { source: "verified_bookings", style: m ? { matched_on: m.on, ...summarize(m.rows) } : null, salon: salonSummary.get(salon_id) ?? null })
  }
  return out
}

/** sort: "feedback" 용 점수. 평가가 적으면 중간값(3점)에 가깝게 — 5명짜리 만점이 100명짜리 4.8 을 이기지 않게 */
export function feedbackScore(f: AgentFeedback | undefined): number {
  const s = f?.style ?? f?.salon
  return s ? (s.satisfaction_avg * s.count + 3 * 10) / (s.count + 10) : 3
}

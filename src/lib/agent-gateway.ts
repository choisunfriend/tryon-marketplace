// ============================================================================
// (2026-12-05) 외부 AI 에이전트 출입구 — 키 확인 · 도구 4개
// ============================================================================
// 몰 화면은 앱 안에서만 열리지만, 등록된 에이전트(Claude, 피클 등)는 이 출입구로
// 상품·헤어스타일을 찾고, 고른 ID 로 "입어 보기" 작업을 만들 수 있습니다.
//   · 인증: Authorization: Bearer spk_…  (D1 agent_clients 에 SHA-256 해시로 등록된 키만)
//   · 내보내는 것: 이름·썸네일·가격·구매/예약 링크 — 3D 메쉬·헤어 스펙 원본은 안 내보냄
//   · 노출 범위: 앱 손님에게 보이는 것과 같음(영업 중 입점사의 active 상품·스타일)
// 표 구조: migrations/0014_agent_gateway.sql · 키 만들기: scripts/agent-key.mjs
// ============================================================================

import { getCloudflareContext } from "@opennextjs/cloudflare"
import type { D1Database } from "@/lib/products-db"
import { feedbackFor, feedbackScore, parseProfile, type AgentFeedback } from "@/lib/service-reviews"

export const AGENT_JOB_DAYS = 7
const MAX_PICK = 3 // 한 작업에 옷·헤어 각각 최대 3개
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/

// ----------------------------------------------------------------------------
// 인증
// ----------------------------------------------------------------------------
export interface AgentClient {
  id: string
  name: string
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("")
}

// 키 받는 곳: ① Authorization: Bearer spk_… (권장)
//            ② 주소 ?key=spk_… — claude.ai 커스텀 커넥터처럼 헤더를 못 넣는 곳의 "테스트용".
//               주소는 로그·기록에 남으므로 운영에서는 끄기: 환경변수 AGENT_URL_KEY=off
const KEY_RE = /^spk_[A-Za-z0-9_-]{20,120}$/
function keyFrom(request: Request): string | null {
  // 헤더 형식이 클라이언트마다 달라 모두 받음: "Bearer spk_…" · "spk_…" · X-API-Key · Api-Key
  for (const h of ["authorization", "x-api-key", "api-key"]) {
    const v = (request.headers.get(h) ?? "").trim().replace(/^(Bearer|Token|ApiKey)\s+/i, "")
    if (KEY_RE.test(v)) return v
  }
  if (process.env.AGENT_URL_KEY === "off") return null
  const q = new URL(request.url).searchParams.get("key")
  return q && KEY_RE.test(q) ? q : null
}

// (2026-12-05) 공개 모드 — 키 없이도 누구나(모든 에이전트가 같은 방식으로) 씀. 키를 보내면 그 파트너로 기록·한도.
//   끄기(키 필수로 되돌림): 환경변수 AGENT_PUBLIC=off
//   키 없는 요청은 agent_clients 의 'ag_public' 행으로 기록 (migrations/0015_agent_public.sql)
export const PUBLIC_CLIENT: AgentClient = { id: "ag_public", name: "public" }
export function agentPublicOn(): boolean {
  return (process.env.AGENT_PUBLIC ?? "").trim().toLowerCase() !== "off"
}
// 요청에 키(헤더·주소)가 실려 왔는지 — 잘못된 키는 공개로 내려 주지 않고 401 (파트너가 실수를 알아채게)
export function hasAgentKey(request: Request): boolean {
  if (["authorization", "x-api-key", "api-key"].some((h) => (request.headers.get(h) ?? "").trim() !== "")) return true
  return new URL(request.url).searchParams.has("key")
}
export function clientIp(request: Request): string {
  return (request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0] ?? "unknown").trim().slice(0, 64)
}

export async function agentFromRequest(db: D1Database, request: Request): Promise<AgentClient | null> {
  const key = keyFrom(request)
  if (!key) return null
  const hash = await sha256Hex(key)
  const row = await db
    .prepare(`SELECT id, name FROM agent_clients WHERE key_hash = ? AND status = 'active'`)
    .bind(hash)
    .first<AgentClient>()
  if (!row) return null
  // 마지막 사용 시각 — 실패해도 요청은 계속
  db.prepare(`UPDATE agent_clients SET last_used_at = ? WHERE id = ?`).bind(new Date().toISOString(), row.id).run().catch(() => {})
  return row
}

type Limiter = { limit(opts: { key: string }): Promise<{ success: boolean }> }
// key: 파트너는 클라이언트 id, 공개(키 없음)는 'ip:<주소>'
export async function overAgentLimit(clientId: string): Promise<boolean> {
  try {
    const { env } = await getCloudflareContext({ async: true })
    const lim = (env as unknown as { AGENT_LIMITER?: Limiter }).AGENT_LIMITER
    if (!lim) return false
    return !(await lim.limit({ key: clientId })).success
  } catch {
    return false
  }
}

// ----------------------------------------------------------------------------
// 공용
// ----------------------------------------------------------------------------
// 앱 주소(경로 포함) — 앱은 도메인 루트가 아니라 /haircut-helper-app/ 에 있음. 바꾸려면 환경변수 AGENT_APP_URL
const DEFAULT_APP_URL = "https://choisunfriend.github.io/haircut-helper-app/"
function appBase(): string {
  const v = (process.env.AGENT_APP_URL ?? "").trim()
  return /^https:\/\/[^\s]+$/.test(v) ? v : DEFAULT_APP_URL
}

// 앱을 여는 링크 — 앱이 이 쿼리를 읽어 해당 화면을 띄움 (앱 쪽 처리 필요)
function appLink(params: Record<string, string>): string {
  const u = new URL(appBase())
  for (const [k, v] of Object.entries({ from: "agent", ...params })) u.searchParams.set(k, v)
  return u.toString()
}

function absUrl(v: unknown, origin: string): string | null {
  if (typeof v !== "string" || !v.trim()) return null
  const s = v.trim()
  if (/^https:\/\//i.test(s)) return s
  if (s.startsWith("/")) return origin + s
  return null
}

function parseMaybeJson(v: unknown): unknown {
  if (typeof v === "string" && /^[[{]/.test(v.trim())) {
    try {
      return JSON.parse(v)
    } catch {
      return v
    }
  }
  return v
}

// 상품 행에서 대표 이미지 하나 — 컬럼 구성이 입점사마다 달라 여러 곳을 차례로 봄
function productImage(row: Record<string, unknown>, origin: string): string | null {
  const direct = absUrl(row.image_url, origin) ?? absUrl(row.thumbnail_url, origin) ?? absUrl(row.image, origin)
  if (direct) return direct
  for (const key of ["images", "media"]) {
    const v = parseMaybeJson(row[key])
    const list: unknown[] = Array.isArray(v)
      ? v
      : v && typeof v === "object"
        ? [(v as Record<string, unknown>).thumbnail, (v as Record<string, unknown>).cover, ...(((v as Record<string, unknown>).images as unknown[]) ?? [])]
        : []
    for (const it of list) {
      const u = absUrl(typeof it === "object" && it ? (it as Record<string, unknown>).url ?? (it as Record<string, unknown>).src : it, origin)
      if (u) return u
    }
  }
  return null
}

// (2026-12-05) 업체가 쓴 글을 에이전트에게 넘길 때 — 줄바꿈·제어 문자·보이지 않는 문자 제거, 공백 하나로, 길이 자름
//   상품명·주소 등에 에이전트를 속이려는 문장(프롬프트 인젝션)을 길게 넣지 못하게. 데이터 자체는 바꾸지 않음(내보낼 때만)
const CTRL_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g
export function cleanText(v: unknown, max: number): string | null {
  if (v === null || v === undefined) return null
  const s = String(v).replace(CTRL_RE, " ").replace(/\s+/g, " ").trim()
  if (!s) return null
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s
}

function clampInt(v: unknown, def: number, min: number, max: number): number {
  const n = Math.floor(Number(v))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def
}

function cleanQuery(v: unknown): string | null {
  if (typeof v !== "string") return null
  const s = v.trim().slice(0, 60)
  return s ? s : null
}

function likeArg(q: string): string {
  return `%${q.replace(/[%_\\]/g, (c) => "\\" + c)}%`
}

function idList(v: unknown, label: string): string[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) throw new Error(`${label} must be an array of ids`)
  const ids = Array.from(new Set(v.map(String)))
  if (ids.length > MAX_PICK) throw new Error(`${label}: at most ${MAX_PICK}`)
  for (const id of ids) if (!ID_RE.test(id)) throw new Error(`${label}: invalid id ${id.slice(0, 40)}`)
  return ids
}

// ----------------------------------------------------------------------------
// 옷
// ----------------------------------------------------------------------------
export interface AgentOutfit {
  type: "outfit"
  product_id: string
  name: string
  brand: string | null
  gender: string | null
  category: string | null
  price: number | null
  currency: string | null
  image: string | null
  try_on_3d: boolean
  action: { label: string; url: string }
}

async function productColumns(db: D1Database): Promise<Set<string>> {
  const r = await db.prepare(`PRAGMA table_info(products)`).all<{ name: string }>()
  return new Set((r.results ?? []).map((c) => c.name))
}

function toOutfit(row: Record<string, unknown>, origin: string): AgentOutfit {
  const id = String(row.id)
  const price = Number(row.price)
  const has3d = !!(row.model3d || row.model_path || row.obj || row.avatar)
  return {
    type: "outfit",
    product_id: id,
    name: cleanText(row.name, 80) ?? "",
    brand: cleanText(row.brand ?? row.store_name, 60),
    gender: cleanText(row.gender, 12),
    category: cleanText(row.category, 40),
    price: Number.isFinite(price) ? price : null,
    currency: cleanText(row.currency, 8),
    image: productImage(row, origin),
    try_on_3d: has3d,
    action: { label: "구매하기", url: appLink({ product: id }) },
  }
}

// 고객에게 보이는 상품만: 상품 status 가 있으면 active/published, 입점사가 있으면 영업 중
function visibleProductWhere(cols: Set<string>): string {
  const w: string[] = []
  if (cols.has("status")) w.push(`(p.status IS NULL OR p.status IN ('active', 'published'))`)
  if (cols.has("store_id")) w.push(`(p.store_id IS NULL OR st.status = 'active')`)
  return w.length ? w.join(" AND ") : "1=1"
}

export async function searchOutfits(
  db: D1Database,
  origin: string,
  args: Record<string, unknown>
): Promise<AgentOutfit[]> {
  const cols = await productColumns(db)
  const join = cols.has("store_id") ? `LEFT JOIN stores st ON st.id = p.store_id` : ""
  const storeName = cols.has("store_id") ? `, st.name AS store_name` : ""
  const where = [visibleProductWhere(cols)]
  const binds: unknown[] = []
  const q = cleanQuery(args.query)
  if (q) {
    const fields = ["name", "description", "category", "subcategory", "brand"].filter((c) => cols.has(c))
    where.push(`(${fields.map((f) => `p.${f} LIKE ? ESCAPE '\\'`).join(" OR ")})`)
    for (let i = 0; i < fields.length; i++) binds.push(likeArg(q))
  }
  const gender = typeof args.gender === "string" ? args.gender : ""
  if (cols.has("gender") && (gender === "male" || gender === "female")) {
    where.push(`(p.gender IS NULL OR p.gender IN (?, 'unisex', 'both'))`)
    binds.push(gender)
  }
  const limit = clampInt(args.limit, 10, 1, 20)
  const order = cols.has("updated_at") ? "p.updated_at DESC" : "p.rowid DESC"
  const r = await db
    .prepare(`SELECT p.*${storeName} FROM products p ${join} WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ?`)
    .bind(...binds, limit)
    .all<Record<string, unknown>>()
  return (r.results ?? []).map((row) => toOutfit(row, origin))
}

async function outfitsByIds(db: D1Database, origin: string, ids: string[]): Promise<AgentOutfit[]> {
  if (!ids.length) return []
  const cols = await productColumns(db)
  const join = cols.has("store_id") ? `LEFT JOIN stores st ON st.id = p.store_id` : ""
  const storeName = cols.has("store_id") ? `, st.name AS store_name` : ""
  const r = await db
    .prepare(
      `SELECT p.*${storeName} FROM products p ${join}
        WHERE ${visibleProductWhere(cols)} AND CAST(p.id AS TEXT) IN (${ids.map(() => "?").join(",")})`
    )
    .bind(...ids)
    .all<Record<string, unknown>>()
  return (r.results ?? []).map((row) => toOutfit(row, origin))
}

// ----------------------------------------------------------------------------
// 헤어스타일 (미용실 지도)
// ----------------------------------------------------------------------------
export interface AgentHairStyle {
  type: "hair"
  style_id: string
  name: string
  gender: string
  price: number | null
  currency: string | null
  duration_min: number | null
  color: string | null
  image: string | null
  salon: { id: string; name: string; address: string | null; distance_km: number | null; is_demo: boolean }
  action: { label: string; url: string }
  feedback?: AgentFeedback // (2026-12-26) 예약한 손님의 규격 평가 요약 — 검색 결과에만
}

interface StyleRow {
  id: string
  name: string
  gender: string
  price_minor: number | null
  currency: string | null
  duration_min: number | null
  thumbnail_url: string | null
  color: string | null
  salon_id: string
  salon_name: string
  address: string | null
  lat: number
  lng: number
  is_demo: number
}

const STYLE_SELECT = `SELECT ss.id, ss.name, ss.gender, ss.price_minor, ss.currency, ss.duration_min, ss.thumbnail_url,
         json_extract(ss.spec, '$.color') AS color,
         sa.id AS salon_id, sa.name AS salon_name, sa.address, sa.lat, sa.lng, sa.is_demo
    FROM salon_styles ss
    JOIN salons sa ON sa.id = ss.salon_id
    JOIN stores st ON st.id = sa.store_id
   WHERE ss.status = 'active' AND sa.status = 'active' AND st.status = 'active'`

function km(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371
  const toR = (d: number) => (d * Math.PI) / 180
  const dLat = toR(bLat - aLat)
  const dLng = toR(bLng - aLng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(aLat)) * Math.cos(toR(bLat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

function toHair(r: StyleRow, origin: string, near?: { lat: number; lng: number }): AgentHairStyle {
  // 가격은 최소 단위(price_minor) — KRW 는 그대로, 그 밖에는 /100
  const zeroDecimal = !r.currency || ["KRW", "JPY"].includes(r.currency.toUpperCase())
  const price = r.price_minor == null ? null : zeroDecimal ? r.price_minor : r.price_minor / 100
  return {
    type: "hair",
    style_id: r.id,
    name: cleanText(r.name, 80) ?? "",
    gender: cleanText(r.gender, 12) ?? "",
    price,
    currency: cleanText(r.currency, 8),
    duration_min: r.duration_min,
    color: typeof r.color === "string" && /^#[0-9A-Fa-f]{6}$/.test(r.color) ? r.color : null,
    image: absUrl(r.thumbnail_url, origin),
    salon: {
      id: r.salon_id,
      name: cleanText(r.salon_name, 80) ?? "",
      address: cleanText(r.address, 120),
      distance_km: near ? Math.round(km(near.lat, near.lng, r.lat, r.lng) * 10) / 10 : null,
      is_demo: r.is_demo === 1,
    },
    action: {
      label: r.is_demo === 1 ? "미용실 보기" : "예약하기",
      url: appLink({ salon: r.salon_id, style: r.id }),
    },
  }
}

export async function searchHairStyles(
  db: D1Database,
  origin: string,
  args: Record<string, unknown>
): Promise<AgentHairStyle[]> {
  const where: string[] = []
  const binds: unknown[] = []
  const q = cleanQuery(args.query)
  if (q) {
    where.push(`(ss.name LIKE ? ESCAPE '\\' OR sa.name LIKE ? ESCAPE '\\' OR sa.address LIKE ? ESCAPE '\\')`)
    binds.push(likeArg(q), likeArg(q), likeArg(q))
  }
  const gender = typeof args.gender === "string" ? args.gender : ""
  if (gender === "male" || gender === "female") {
    where.push(`ss.gender IN (?, 'both')`)
    binds.push(gender)
  }
  let near: { lat: number; lng: number } | undefined
  const n = args.near as Record<string, unknown> | undefined
  if (n && Number.isFinite(Number(n.lat)) && Number.isFinite(Number(n.lng))) {
    near = { lat: Math.max(-90, Math.min(90, Number(n.lat))), lng: Math.max(-180, Math.min(180, Number(n.lng))) }
    const radius = clampInt(n.radius_km, 5, 1, 50)
    const dLat = radius / 111
    const dLng = radius / (111 * Math.max(0.1, Math.cos((near.lat * Math.PI) / 180)))
    where.push(`sa.lat BETWEEN ? AND ? AND sa.lng BETWEEN ? AND ?`)
    binds.push(near.lat - dLat, near.lat + dLat, near.lng - dLng, near.lng + dLng)
  }
  const limit = clampInt(args.limit, 10, 1, 20)
  const byFeedback = args.sort === "feedback" // (2026-12-26) 후보 100개까지 보고 평가 순으로
  const r = await db
    .prepare(`${STYLE_SELECT}${where.length ? " AND " + where.join(" AND ") : ""} ORDER BY sa.is_demo, ss.sort, ss.updated_at DESC LIMIT ?`)
    .bind(...binds, near || byFeedback ? 100 : limit)
    .all<StyleRow>()
  const list = (r.results ?? []).map((row) => toHair(row, origin, near))
  if (near) list.sort((a, b) => (a.salon.distance_km ?? 0) - (b.salon.distance_km ?? 0))
  const picked = byFeedback ? list : list.slice(0, limit)
  const fb = await feedbackFor(db, picked.map((h) => ({ style_id: h.style_id, salon_id: h.salon.id })), parseProfile(args))
  const out = picked.map((h) => ({ ...h, feedback: fb.get(h.style_id) }))
  // 예시 미용실은 늘 뒤로 (sort 는 같은 점수면 원래 순서를 지킴)
  if (byFeedback) out.sort((a, b) => Number(a.salon.is_demo) - Number(b.salon.is_demo) || feedbackScore(b.feedback) - feedbackScore(a.feedback))
  return out.slice(0, limit)
}

async function hairByIds(db: D1Database, origin: string, ids: string[]): Promise<AgentHairStyle[]> {
  if (!ids.length) return []
  const r = await db
    .prepare(`${STYLE_SELECT} AND ss.id IN (${ids.map(() => "?").join(",")})`)
    .bind(...ids)
    .all<StyleRow>()
  return (r.results ?? []).map((row) => toHair(row, origin))
}

// ----------------------------------------------------------------------------
// 입어 보기 작업
// ----------------------------------------------------------------------------
// 지금(1단계): 고른 항목을 확인해 카드(이미지·가격·구매/예약 링크)와 앱 미리보기 링크를 바로 돌려줌.
// 다음 단계: 회전 영상·합성 카드 이미지를 만들어 result.card_image / video_url 을 채움 (status 'queued' → 'ready').
// (2026-12-14) 결과 전달 — 손님이 에이전트와 이야기하는 통로(안경·TV·대화창)는 에이전트가 앎.
//   에이전트가 create_tryon 에 deliver_to 를 주면, 손님 폰(앱)이 그린 그림·영상을 우리 서버가 받아
//   <b>저장하지 않고</b> 에이전트가 준 받는 주소(callback_url)로 바로 넘김.
//   키는 필요 없음 — 받는 주소만 미리 등록(agent_callbacks, migrations/0018_agent_callback.sql).
//   등록 안 된 주소는 거절하므로 결과는 등록된 파트너에게만 감.
//   우리 쪽에 남는 것: "보냈다/실패" 상태와 시각뿐(결과물 없음).
export const DELIVER_TO = ["glasses", "tv", "chat"] as const
export type DeliverTo = (typeof DELIVER_TO)[number]

export interface AgentTryonDelivery {
  to: DeliverTo
  status: "waiting" | "sent" | "failed"
  sent: string[] // 넘긴 파일 이름 (card.jpg · clip.mp4 …)
  updated_at: string | null
  error?: string
}

export interface AgentTryonResult {
  job_id: string
  status: "queued" | "ready" | "failed"
  card_image: string | null // 예전 형식 호환 — 늘 null (결과물은 저장하지 않음)
  video_url: string | null
  delivery: AgentTryonDelivery | null // deliver_to 를 안 줬으면 null (손님 폰에서만 봄)
  // 이 작업 전용 서명 비밀 — create_tryon 응답에만 실림(get_tryon 에는 안 나옴). 받은 결과의 서명 확인용
  delivery_secret?: string
  items: (AgentOutfit | AgentHairStyle)[]
  missing: string[]
  preview_url: string
  expires_at: string
  note: string
}

/** 등록된 받는 주소와 같은 곳(같은 origin, 그 경로 아래)인지 */
function underCallback(registered: string, url: string): boolean {
  try {
    const r = new URL(registered), u = new URL(url)
    if (u.protocol !== "https:" || r.protocol !== "https:" || u.origin !== r.origin) return false
    const base = r.pathname.endsWith("/") ? r.pathname : r.pathname + "/"
    return u.pathname === r.pathname || u.pathname.startsWith(base)
  } catch {
    return false
  }
}

/** 등록된 받는 주소 중 이 주소를 덮는 것이 있는지 */
async function callbackRegistered(db: D1Database, url: string): Promise<boolean> {
  const rows = await db.prepare(`SELECT url FROM agent_callbacks WHERE status = 'active'`).all<{ url: string }>()
  return (rows.results ?? []).some((r) => underCallback(r.url, url))
}

export async function createTryon(
  db: D1Database,
  origin: string,
  client: AgentClient,
  args: Record<string, unknown>
): Promise<AgentTryonResult> {
  const outfitIds = idList(args.outfit_ids, "outfit_ids")
  const hairIds = idList(args.hair_style_ids, "hair_style_ids")
  if (!outfitIds.length && !hairIds.length) throw new Error("Pick at least one outfit_id or hair_style_id")
  const customerRef = typeof args.customer_ref === "string" ? args.customer_ref.trim().slice(0, 80) || null : null

  // 결과 보낼 곳 — 받는 주소를 등록한 파트너만. 주소는 등록한 것(또는 그 아래 경로)만 받음
  let deliverTo: DeliverTo | null = null
  let callback: string | null = null
  if (args.deliver_to != null && args.deliver_to !== "") {
    if (!DELIVER_TO.includes(args.deliver_to as DeliverTo)) throw new Error("deliver_to must be one of: " + DELIVER_TO.join(", "))
    if (typeof args.callback_url !== "string" || !args.callback_url) throw new Error("deliver_to needs callback_url (where to send the result)")
    if (!(await callbackRegistered(db, args.callback_url)))
      throw new Error("callback_url is not registered — ask Today's Stylepeek to register your https address (no key needed)")
    callback = args.callback_url
    deliverTo = args.deliver_to as DeliverTo
  }

  const [outfits, hair] = await Promise.all([outfitsByIds(db, origin, outfitIds), hairByIds(db, origin, hairIds)])
  const found = new Set([...outfits.map((o) => o.product_id), ...hair.map((h) => h.style_id)])
  const missing = [...outfitIds, ...hairIds].filter((id) => !found.has(id))
  if (!outfits.length && !hair.length) throw new Error("None of the ids were found (or they are no longer on sale)")

  // (2026-12-05) 도배 방지 ① 만료된 작업을 조금씩 지움(정해진 시간 작업 없이 — 만들 때마다 최대 200개)
  const nowIso = new Date().toISOString()
  try {
    await db
      .prepare(`DELETE FROM agent_tryon_jobs WHERE id IN (SELECT id FROM agent_tryon_jobs WHERE expires_at < ? LIMIT 200)`)
      .bind(nowIso)
      .run()
  } catch {
    /* 정리가 실패해도 새 작업은 만든다 */
  }
  // ② 공개(키 없음) 사용자 전체의 하루 생성 한도 — 넘으면 파트너 키로만. 바꾸기: 환경변수 AGENT_PUBLIC_DAILY (기본 2000)
  if (client.id === "ag_public") {
    const cap = clampInt(process.env.AGENT_PUBLIC_DAILY, 2000, 0, 1_000_000)
    const since = new Date(Date.now() - 86400_000).toISOString()
    const row = await db
      .prepare(`SELECT COUNT(*) AS n FROM agent_tryon_jobs WHERE client_id = 'ag_public' AND created_at >= ?`)
      .bind(since)
      .first<{ n: number }>()
    if ((row?.n ?? 0) >= cap) throw new Error("Daily limit for keyless use reached — try again later or use a partner key")
  }

  const id = `tj_${crypto.randomUUID().replace(/-/g, "")}`
  // 결과 열쇠(mt) — preview_url 에 실려 손님 폰으로만 감. 이 작업에 결과를 보낼 수 있는 건 링크를 연 폰뿐.
  //   보낼 주소는 링크에 넣지 않음(링크를 고쳐 손님 결과를 엉뚱한 곳으로 빼돌리지 못하게) — 서버 DB(_cb)에만.
  const mediaToken = deliverTo ? crypto.randomUUID().replace(/-/g, "") : null
  const deliverySecret = deliverTo ? crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "") : null
  const now = new Date()
  const expires = new Date(now.getTime() + AGENT_JOB_DAYS * 86400_000).toISOString()
  const result: AgentTryonResult = {
    job_id: id,
    status: "ready",
    card_image: null,
    video_url: null,
    delivery: deliverTo ? { to: deliverTo, status: "waiting", sent: [], updated_at: null } : null,
    items: [...hair, ...outfits],
    missing,
    // 앱(js/61-agent-link.js)이 링크만 보고 바로 입히도록 고른 ID 를 함께 담음
    preview_url: appLink({
      tryon: id,
      ...(mediaToken && deliverTo ? { mt: mediaToken, dt: deliverTo } : {}),
      ...(outfits.length ? { outfits: outfits.map((o) => o.product_id).join(",") } : {}),
      ...(hair.length ? { hair: hair.map((h) => h.style_id).join(",") } : {}),
    }),
    expires_at: expires,
    note:
      "Show each item's image with its action button. The customer can open preview_url in the Today's Stylepeek app to try the picks on in 3D. If the customer has saved photos in the app, the app first asks for their phone lock (Face ID, fingerprint or passcode) to protect them — tell the customer so it isn't a surprise. The try-on is drawn on the customer's phone with their own photos." +
      (deliverTo
        ? ` When it is drawn, the phone sends the finished ${deliverTo === "chat" ? "picture" : "picture and a 4-second turnaround video"} to callback_url as POST requests, signed with delivery_secret (X-Stylepeek-Signature) — keep delivery_secret to check them; it is shown only now. Today's Stylepeek does not keep them: show them on the customer's ${deliverTo} as they arrive. get_tryon shows only whether they were sent.`
        : " Nothing is sent back: pass deliver_to (glasses, tv or chat) and a registered callback_url if you want the finished picture or video."),
  }
  const stored = { ...result, ...(mediaToken ? { _mt: await sha256Hex(mediaToken), _cb: callback, _ds: deliverySecret } : {}) }
  await db
    .prepare(
      `INSERT INTO agent_tryon_jobs (id, client_id, customer_ref, outfit_ids, hair_style_ids, status, result, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, 'ready', ?, ?, ?)`
    )
    .bind(id, client.id, customerRef, JSON.stringify(outfitIds), JSON.stringify(hairIds), JSON.stringify(stored), now.toISOString(), expires)
    .run()
  return deliverySecret ? { ...result, delivery_secret: deliverySecret } : result
}

/** 저장된 결과 JSON 에서 내부 필드(_mt·_cb)를 빼고, 예전 작업은 기본값을 채움 */
function publicTryon(raw: Record<string, unknown>): AgentTryonResult {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(raw)) if (!k.startsWith("_")) out[k] = v
  if (!("delivery" in out)) out.delivery = null
  delete out.media_status
  delete out.rendered_at
  delete out.glance_url
  return out as unknown as AgentTryonResult
}

// ----------------------------------------------------------------------------
// (2026-12-14) 결과 넘기기 — 폰이 보낸 파일을 저장 없이 에이전트 받는 주소로
// ----------------------------------------------------------------------------
//   폰 → POST /api/agent/tryon/<job_id>/<file>?t=<mt>   (본문 = 파일 그대로)
//   서버 → POST <callback_url>  본문 = 같은 파일, 헤더:
//     X-Stylepeek-Job: <job_id> · X-Stylepeek-File: card.jpg|clip.mp4 … · X-Stylepeek-Deliver-To: glasses|tv|chat
//     X-Stylepeek-Customer-Ref: <create_tryon 에 준 값, 있으면>
//     X-Stylepeek-Timestamp: <유닉스 초>
//     X-Stylepeek-Signature: v1=<HMAC-SHA256 16진수>
//       비밀값 = create_tryon 응답의 delivery_secret (작업마다 새로 · 에이전트만 앎)
//       서명할 글 = "<timestamp>.<job_id>.<file>.<본문 SHA-256 16진수>"
export const TRYON_MEDIA = {
  files: {
    "card.jpg": { type: "image/jpeg", max: 1_500_000, kind: "card" },
    "card.webp": { type: "image/webp", max: 1_500_000, kind: "card" },
    "clip.mp4": { type: "video/mp4", max: 12_000_000, kind: "clip" },
    "clip.webm": { type: "video/webm", max: 12_000_000, kind: "clip" },
  } as Record<string, { type: string; max: number; kind: "card" | "clip" }>,
}
export const TRYON_JOB_RE = /^tj_[a-f0-9]{32}$/

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("")
}
export async function signDelivery(secretHex: string, ts: string, jobId: string, file: string, body: ArrayBuffer): Promise<string> {
  const bodyHash = hex(await crypto.subtle.digest("SHA-256", body))
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secretHex), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return "v1=" + hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}.${jobId}.${file}.${bodyHash}`)))
}

export class DeliveryError extends Error {
  constructor(msg: string, public code: 400 | 403 | 404 | 502) {
    super(msg)
  }
}

/** 폰이 그린 결과 파일 하나를 받아 에이전트에게 넘김(저장 안 함). 성공하면 공개 결과를 돌려줌 */
export async function relayTryonMedia(
  db: D1Database,
  jobId: string,
  file: string,
  token: string,
  contentType: string,
  body: ArrayBuffer,
  fetcher: typeof fetch = fetch
): Promise<AgentTryonResult> {
  if (!TRYON_JOB_RE.test(jobId)) throw new DeliveryError("Invalid job_id", 404)
  const spec = TRYON_MEDIA.files[file]
  if (!spec) throw new DeliveryError("Unsupported file", 400)
  if (!/^[a-f0-9]{32}$/.test(token)) throw new DeliveryError("Bad token", 403)
  if ((contentType || "").split(";")[0].trim().toLowerCase() !== spec.type) throw new DeliveryError("Content-Type must be " + spec.type, 400)
  if (!body.byteLength || body.byteLength > spec.max) throw new DeliveryError("File too large or empty", 400)

  const row = await db
    .prepare(`SELECT customer_ref, result, expires_at FROM agent_tryon_jobs WHERE id = ?`)
    .bind(jobId)
    .first<{ customer_ref: string | null; result: string | null; expires_at: string }>()
  if (!row || !row.result || row.expires_at < new Date().toISOString()) throw new DeliveryError("Job not found or expired", 404)
  const raw = JSON.parse(row.result) as Record<string, unknown>
  if (!raw._mt || raw._mt !== (await sha256Hex(token))) throw new DeliveryError("Bad token", 403)
  const delivery = raw.delivery as AgentTryonDelivery | null
  if (!delivery || typeof raw._cb !== "string") throw new DeliveryError("This job has no delivery", 400)
  if (delivery.to === "chat" && spec.kind === "clip") throw new DeliveryError("Chat delivery takes the picture only", 400)

  // 지금도 등록된 주소인지 다시 확인(등록을 끈 경우)
  if (typeof raw._ds !== "string" || !(await callbackRegistered(db, raw._cb))) throw new DeliveryError("Callback is no longer registered", 403)

  const ts = Math.floor(Date.now() / 1000).toString()
  const headers: Record<string, string> = {
    "Content-Type": spec.type,
    "X-Stylepeek-Job": jobId,
    "X-Stylepeek-File": file,
    "X-Stylepeek-Deliver-To": delivery.to,
    "X-Stylepeek-Timestamp": ts,
    "X-Stylepeek-Signature": await signDelivery(raw._ds, ts, jobId, file, body),
  }
  if (row.customer_ref) headers["X-Stylepeek-Customer-Ref"] = row.customer_ref

  let ok = false
  let err = ""
  try {
    const r = await fetcher(raw._cb, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(15_000) })
    ok = r.status >= 200 && r.status < 300
    if (!ok) err = "callback answered " + r.status
  } catch (e) {
    err = "callback unreachable"
    void e
  }

  const sent = new Set(delivery.sent ?? [])
  if (ok) sent.add(file)
  const next: AgentTryonDelivery = {
    to: delivery.to,
    status: ok ? "sent" : sent.size ? "sent" : "failed",
    sent: [...sent],
    updated_at: new Date().toISOString(),
    ...(ok ? {} : { error: err }),
  }
  raw.delivery = next
  await db.prepare(`UPDATE agent_tryon_jobs SET result = ? WHERE id = ?`).bind(JSON.stringify(raw), jobId).run()
  if (!ok) throw new DeliveryError(err, 502)
  return publicTryon(raw)
}

export async function getTryon(db: D1Database, client: AgentClient, args: Record<string, unknown>): Promise<AgentTryonResult> {
  const id = typeof args.job_id === "string" ? args.job_id : ""
  if (!/^tj_[a-f0-9]{32}$/.test(id)) throw new Error("Invalid job_id")
  // 다른 에이전트의 작업은 안 보임
  const row = await db
    .prepare(`SELECT result, expires_at FROM agent_tryon_jobs WHERE id = ? AND client_id = ?`)
    .bind(id, client.id)
    .first<{ result: string | null; expires_at: string }>()
  if (!row || !row.result || row.expires_at < new Date().toISOString()) throw new Error("Job not found or expired")
  return publicTryon(JSON.parse(row.result) as Record<string, unknown>)
}

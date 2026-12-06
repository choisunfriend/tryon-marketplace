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
  const r = await db
    .prepare(`${STYLE_SELECT}${where.length ? " AND " + where.join(" AND ") : ""} ORDER BY sa.is_demo, ss.sort, ss.updated_at DESC LIMIT ?`)
    .bind(...binds, near ? 100 : limit)
    .all<StyleRow>()
  const list = (r.results ?? []).map((row) => toHair(row, origin, near))
  if (near) list.sort((a, b) => (a.salon.distance_km ?? 0) - (b.salon.distance_km ?? 0))
  return list.slice(0, limit)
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
export interface AgentTryonResult {
  job_id: string
  status: "queued" | "ready" | "failed"
  card_image: string | null
  video_url: string | null
  items: (AgentOutfit | AgentHairStyle)[]
  missing: string[]
  preview_url: string
  expires_at: string
  note: string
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

  const [outfits, hair] = await Promise.all([outfitsByIds(db, origin, outfitIds), hairByIds(db, origin, hairIds)])
  const found = new Set([...outfits.map((o) => o.product_id), ...hair.map((h) => h.style_id)])
  const missing = [...outfitIds, ...hairIds].filter((id) => !found.has(id))
  if (!outfits.length && !hair.length) throw new Error("None of the ids were found (or they are no longer on sale)")

  // (2026-12-05) 도배 방지 ① 만료된 작업을 조금씩 지움(정해진 시간 작업 없이 — 만들 때마다 최대 200개)
  const nowIso = new Date().toISOString()
  await db
    .prepare(`DELETE FROM agent_tryon_jobs WHERE id IN (SELECT id FROM agent_tryon_jobs WHERE expires_at < ? LIMIT 200)`)
    .bind(nowIso)
    .run()
    .catch(() => {})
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
  const now = new Date()
  const expires = new Date(now.getTime() + AGENT_JOB_DAYS * 86400_000).toISOString()
  const result: AgentTryonResult = {
    job_id: id,
    status: "ready",
    card_image: null,
    video_url: null,
    items: [...hair, ...outfits],
    missing,
    // 앱(js/61-agent-link.js)이 링크만 보고 바로 입히도록 고른 ID 를 함께 담음
    preview_url: appLink({
      tryon: id,
      ...(outfits.length ? { outfits: outfits.map((o) => o.product_id).join(",") } : {}),
      ...(hair.length ? { hair: hair.map((h) => h.style_id).join(",") } : {}),
    }),
    expires_at: expires,
    note: "Show each item's image with its action button. The customer can open preview_url in the Today's Stylepeek app to try the picks on in 3D. If the customer has saved photos in the app, the app first asks for their phone lock (Face ID, fingerprint or passcode) to protect them — tell the customer so it isn't a surprise.",
  }
  await db
    .prepare(
      `INSERT INTO agent_tryon_jobs (id, client_id, customer_ref, outfit_ids, hair_style_ids, status, result, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, 'ready', ?, ?, ?)`
    )
    .bind(id, client.id, customerRef, JSON.stringify(outfitIds), JSON.stringify(hairIds), JSON.stringify(result), now.toISOString(), expires)
    .run()
  return result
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
  return JSON.parse(row.result) as AgentTryonResult
}

// ============================================================================
// (2026-12-01) 판매자 앱 푸시 알림 — Firebase Cloud Messaging(FCM) HTTP v1 · 무료
// ============================================================================
// 설정(Cloudflare 비밀값 하나):
//   FCM_SERVICE_ACCOUNT = Firebase 콘솔 → 프로젝트 설정 → 서비스 계정 → "새 비공개 키 생성" 으로 받은 JSON 전체
//   npx wrangler secret put FCM_SERVICE_ACCOUNT   (붙여 넣기)
// 값이 없으면 아무것도 안 보냄(오류 없음) — 예약·승인 같은 본 작업은 그대로 진행
// 아이폰 판매자 앱도 나중에 Firebase 에 APNs 키만 올리면 같은 길로 받음
// ============================================================================
import type { D1Database } from "@/lib/products-db"

export interface PushMessage {
  title: string
  body: string
  /** 앱이 눌렀을 때 열 화면 등 (문자열만) */
  data?: Record<string, string>
}

interface ServiceAccount {
  project_id: string
  client_email: string
  private_key: string
}

function serviceAccount(): ServiceAccount | null {
  const raw = process.env.FCM_SERVICE_ACCOUNT
  if (!raw) return null
  try {
    const sa = JSON.parse(raw) as Partial<ServiceAccount>
    if (!sa.project_id || !sa.client_email || !sa.private_key) return null
    return sa as ServiceAccount
  } catch {
    return null
  }
}

const b64u = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
const b64uText = (s: string) => b64u(new TextEncoder().encode(s))

function pemToPkcs8(pem: string): ArrayBuffer {
  const b64 = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out.buffer
}

// 구글 접근 토큰(1시간) — Worker 인스턴스마다 기억
let cached: { token: string; exp: number } | null = null

async function accessToken(sa: ServiceAccount): Promise<string | null> {
  const now = Math.floor(Date.now() / 1000)
  if (cached && cached.exp - 60 > now) return cached.token
  const header = b64uText(JSON.stringify({ alg: "RS256", typ: "JWT" }))
  const claims = b64uText(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })
  )
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToPkcs8(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  )
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${header}.${claims}`))
  const jwt = `${header}.${claims}.${b64u(new Uint8Array(sig))}`
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  })
  if (!r.ok) {
    console.error("[push] token", r.status, await r.text().catch(() => ""))
    return null
  }
  const d = (await r.json()) as { access_token?: string; expires_in?: number }
  if (!d.access_token) return null
  cached = { token: d.access_token, exp: now + (d.expires_in ?? 3600) }
  return d.access_token
}

async function sendTo(db: D1Database, tokens: string[], msg: PushMessage): Promise<number> {
  const sa = serviceAccount()
  if (!sa || !tokens.length) return 0
  const at = await accessToken(sa)
  if (!at) return 0
  let sent = 0
  for (const token of tokens) {
    try {
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${at}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: {
            token,
            notification: { title: msg.title.slice(0, 100), body: msg.body.slice(0, 300) },
            data: msg.data ?? {},
            android: { priority: "high", notification: { channel_id: "partner" } },
          },
        }),
      })
      if (r.ok) { sent++; continue }
      const t = await r.text().catch(() => "")
      // 앱을 지웠거나 토큰이 바뀜 → 지움
      if (r.status === 404 || /UNREGISTERED|INVALID_ARGUMENT/.test(t)) {
        await db.prepare(`DELETE FROM push_devices WHERE token = ?`).bind(token).run()
      } else {
        console.error("[push] send", r.status, t.slice(0, 200))
      }
    } catch (e) {
      console.error("[push] send", e instanceof Error ? e.message : String(e))
    }
  }
  return sent
}

/** 그 입점사 계정들(대표·직원)의 모든 기기로 */
export async function pushToStore(db: D1Database, storeId: string, msg: PushMessage): Promise<number> {
  try {
    if (!serviceAccount()) return 0
    const r = await db.prepare(`SELECT token FROM push_devices WHERE store_id = ?`).bind(storeId).all<{ token: string }>()
    return await sendTo(db, (r.results ?? []).map((x) => x.token), msg)
  } catch (e) {
    console.error("[push] store", e instanceof Error ? e.message : String(e)) // 0012 마이그레이션 전 등
    return 0
  }
}

/** 기기 등록(같은 토큰이면 주인만 바꿈) */
export async function registerDevice(
  db: D1Database,
  d: { token: string; userId: string; storeId: string | null; platform: string }
): Promise<void> {
  const now = new Date().toISOString()
  await db
    .prepare(
      `INSERT INTO push_devices (token, user_id, store_id, platform, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, store_id = excluded.store_id, platform = excluded.platform, updated_at = excluded.updated_at`
    )
    .bind(d.token, d.userId, d.storeId, d.platform, now, now)
    .run()
}

export async function unregisterDevice(db: D1Database, token: string, userId: string): Promise<void> {
  await db.prepare(`DELETE FROM push_devices WHERE token = ? AND user_id = ?`).bind(token, userId).run()
}

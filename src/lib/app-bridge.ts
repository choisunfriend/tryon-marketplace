"use client"

// ============================================================================
// Today's Stylepeek 앱 ↔ 마켓플레이스(iframe) 메시지 다리 — 허용된 앱 주소하고만 주고받음
// ============================================================================
// 앱은 iframe 을 referrerpolicy="no-referrer" 로 띄우므로 document.referrer 가 비어 있을 수 있습니다.
// 부모 주소는 ① location.ancestorOrigins(크롬·사파리) ② document.referrer ③ 앱이 보낸 gyeol-hello 의
// event.origin 순서로 알아내고, 아래 목록에 있을 때만 씁니다. postMessage 는 그 주소로만 보냅니다("*" 금지).
// 앱 주소를 바꾸면 NEXT_PUBLIC_APP_ORIGINS(공백 구분)를 설정하세요.
// ============================================================================

// (2026-12-01) https://localhost = 안드로이드 APK(Capacitor) — 빠져 있어서 안드로이드 앱에서 「입어 보기」가 안 보였음
const DEFAULT_APP_ORIGINS = ["https://choisunfriend.github.io", "capacitor://localhost", "https://localhost"]

function allowedOrigins(): string[] {
  const raw = process.env.NEXT_PUBLIC_APP_ORIGINS ?? ""
  const list = raw
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => /^(https|capacitor):\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(s))
  return list.length ? list : DEFAULT_APP_ORIGINS
}

let helloOrigin: string | null = null

function inFrame(): boolean {
  try {
    return window.parent !== window
  } catch {
    return true
  }
}

export function parentAppOrigin(): string | null {
  if (typeof window === "undefined" || !inFrame()) return null
  const ok = allowedOrigins()
  const candidates: string[] = []
  try {
    const ao = (window.location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins
    if (ao && ao.length) candidates.push(ao[0])
  } catch {
    /* 없음 */
  }
  try {
    if (document.referrer) candidates.push(new URL(document.referrer).origin)
  } catch {
    /* 없음 */
  }
  if (helloOrigin) candidates.push(helloOrigin)
  return candidates.find((o) => ok.includes(o)) ?? null
}

// 앱이 iframe 을 다 띄운 뒤 보내는 { type: "gyeol-hello" } 를 받아 부모 주소를 기억
export function listenForAppHello(): () => void {
  if (typeof window === "undefined") return () => {}
  const ok = allowedOrigins()
  const onMessage = (e: MessageEvent) => {
    if (e.source !== window.parent || !ok.includes(e.origin)) return
    const d = e.data as { type?: unknown } | null
    if (d && typeof d === "object" && d.type === "gyeol-hello") helloOrigin = e.origin
  }
  window.addEventListener("message", onMessage)
  return () => window.removeEventListener("message", onMessage)
}

export function postToApp(message: unknown): boolean {
  const origin = parentAppOrigin()
  if (!origin) return false
  try {
    window.parent.postMessage(message, origin)
    return true
  } catch {
    return false
  }
}

// (2026-12-01) 판매자 앱(Stylepeek Partner) 안인지 — 앱이 iframe 에 { type: "gyeol-partner-app" } 을 보내 알려 줌
//   판매자 앱 안에서는 「판매자 로그인」을 누르면 새 창 대신 앱의 로그인 창을 엶(gyeol-partner-login)
let partnerApp = false
if (typeof window !== "undefined") {
  window.addEventListener("message", (e: MessageEvent) => {
    if (e.source !== window.parent || !allowedOrigins().includes(e.origin)) return
    const d = e.data as { type?: unknown } | null
    if (d && typeof d === "object" && d.type === "gyeol-partner-app") {
      partnerApp = true
      if (!helloOrigin) helloOrigin = e.origin
    }
  })
}
export function inPartnerApp(): boolean {
  return partnerApp && parentAppOrigin() !== null
}

/** 앱스토어 앱(capacitor) 안에서 열렸는지 — 네이티브 로그인 버튼을 보일지 정할 때 */
// (2026-12-02) 안드로이드 손님 앱(https://localhost)도 네이티브 — 구글은 앱 안 iframe 로그인을 막으므로 앱이 브라우저로 로그인(native-auth.js)
//   판매자 앱도 https://localhost 지만 gyeol-partner-app 으로 알려 오므로 제외(손님 로그인 기능 없음)
function isNativeOrigin(o: string | null): boolean {
  if (!o) return false
  if (o.startsWith("capacitor://")) return true
  return o === "https://localhost" && !partnerApp
}
export function inNativeApp(): boolean {
  return isNativeOrigin(parentAppOrigin())
}

/**
 * (2026-12-01) 앱(iOS·안드로이드)에게 현재 위치를 물어봄 — 앱 안 웹 화면에서 navigator.geolocation 을 쓰면
 * iOS 가 앱을 켤 때마다 "localhost이(가) 위치를 사용하려고 함" 창을 다시 띄움 → 앱이 아이폰 기본 위치 기능으로 받아서 넘겨줌
 *   웹 → 앱  { type: "gyeol-geo-get", id }
 *   앱 → 웹  { type: "gyeol-geo-ack", id }  (받았음 — 이 기능이 있는 앱)
 *            { type: "gyeol-geo", id, lat, lng } | { type: "gyeol-geo", id, error: "denied"|"unavailable" }
 * 예전 앱(이 기능 없음)은 ack 를 안 보내므로 ackMs 안에 답이 없으면 "unsupported" → 호출한 쪽이 navigator.geolocation 으로
 */
export type AppLocation = { lat: number; lng: number } | "unsupported" | "denied" | "unavailable"
export function requestAppLocation(ackMs = 1200, totalMs = 30000): Promise<AppLocation> {
  if (typeof window === "undefined") return Promise.resolve("unsupported")
  const origin = parentAppOrigin()
  if (!origin || !isNativeOrigin(origin)) return Promise.resolve("unsupported")
  const id = Math.random().toString(36).slice(2)
  return new Promise((resolve) => {
    let acked = false
    let done = false
    const finish = (v: AppLocation) => {
      if (done) return
      done = true
      window.removeEventListener("message", onMessage)
      clearTimeout(t1)
      clearTimeout(t2)
      resolve(v)
    }
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window.parent || e.origin !== origin) return
      const d = e.data as { type?: string; id?: string; lat?: number; lng?: number; error?: string } | null
      if (!d || typeof d !== "object" || d.id !== id) return
      if (d.type === "gyeol-geo-ack") acked = true
      else if (d.type === "gyeol-geo") {
        if (typeof d.lat === "number" && typeof d.lng === "number") finish({ lat: d.lat, lng: d.lng })
        else finish(d.error === "denied" ? "denied" : "unavailable")
      }
    }
    window.addEventListener("message", onMessage)
    const t1 = setTimeout(() => { if (!acked) finish("unsupported") }, ackMs)
    const t2 = setTimeout(() => finish("unavailable"), totalMs)
    try {
      window.parent.postMessage({ type: "gyeol-geo-get", id }, origin)
    } catch {
      finish("unsupported")
    }
  })
}

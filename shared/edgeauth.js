// 檢查登入：問 Supabase 這個憑證是不是有效。結果在邊緣快取 5 分鐘，不用每次都問。
const DEFAULT_URL = 'https://diifvlgkysbikxqkvnxc.supabase.co';
const DEFAULT_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRpaWZ2bGdreXNiaWt4cWt2bnhjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5MzM1MDgsImV4cCI6MjExMjUwOTUwOH0.KsaLJ_o-V3_yTHaq8giS9QEE_Mnp2UNjjhWqoeTN5U0';
const OK = new Map();
export async function authorized(request, env) {
  const auth = request.headers.get('Authorization') || ''; if (!auth.startsWith('Bearer ') || auth.length < 40) return false;
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(auth)))].map(x => x.toString(16).padStart(2, '0')).join('');
  const m = OK.get(h); if (m && m > Date.now()) return true;
  const key = new Request(`https://auth-cache.local/${h}`); const cache = caches.default;
  if (await cache.match(key)) { OK.set(h, Date.now() + 300e3); return true; }
  const r = await fetch(`${env.SUPABASE_URL || DEFAULT_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY || DEFAULT_ANON, Authorization: auth } });
  if (!r.ok) return false;
  OK.set(h, Date.now() + 300e3); if (OK.size > 1000) OK.delete(OK.keys().next().value);
  await cache.put(key, new Response('1', { headers: { 'Cache-Control': 'max-age=300' } }));
  return true;
}

// 取得登入者（id、email），同樣快取 5 分鐘
const USERS = new Map();
export async function getUser(request, env) {
  const auth = request.headers.get('Authorization') || ''; if (!auth.startsWith('Bearer ') || auth.length < 40) return null;
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('u' + auth)))].map(x => x.toString(16).padStart(2, '0')).join('');
  const m = USERS.get(h); if (m && m.exp > Date.now()) return m.u;
  const key = new Request(`https://auth-cache.local/user/${h}`); const cache = caches.default;
  const hit = await cache.match(key); if (hit) { const u = await hit.json(); USERS.set(h, { u, exp: Date.now() + 300e3 }); return u; }
  const r = await fetch(`${env.SUPABASE_URL || DEFAULT_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY || DEFAULT_ANON, Authorization: auth } });
  if (!r.ok) return null; const j = await r.json(); const u = { id: j.id, email: j.email };
  USERS.set(h, { u, exp: Date.now() + 300e3 }); if (USERS.size > 1000) USERS.delete(USERS.keys().next().value);
  await cache.put(key, new Response(JSON.stringify(u), { headers: { 'Cache-Control': 'max-age=300', 'Content-Type': 'application/json' } }));
  return u;
}

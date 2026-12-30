import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
export const env = (k: string) => Deno.env.get(k)?.trim() || ''
const origins = () => env('ECC_ALLOWED_ORIGINS').split(',').map(s => s.trim()).filter(Boolean)
export class Problem extends Error { constructor(public status: number, public slug: string, detail: string) { super(detail) } }
const cors = (r: Request) => { const o = r.headers.get('origin') ?? ''; return origins().includes(o) ? { 'access-control-allow-origin': o, 'access-control-allow-headers': 'authorization, apikey, x-client-info, content-type, x-app', 'access-control-allow-methods': 'POST', vary: 'origin' } : { vary: 'origin' } }
export function serve(fn: (r: Request, body: Record<string, unknown>) => Promise<unknown>) {
  Deno.serve(async r => {
    if (r.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(r) as HeadersInit })
    try {
      if (r.method !== 'POST') throw new Problem(405, 'method', 'Use POST')
      const o = r.headers.get('origin'); if (o && !origins().includes(o)) throw new Problem(403, 'origin', 'This site is not allowed to call the service')
      return Response.json(await fn(r, await r.json().catch(() => ({}))), { headers: cors(r) as HeadersInit })
    } catch (e) {
      const p = e instanceof Problem ? e : null; if (!p) console.error(e)
      return new Response(JSON.stringify({ type: `https://ldos.app/problems/${p?.slug ?? 'internal'}`, title: p ? 'The request could not be completed' : 'Something went wrong', status: p?.status ?? 500, detail: p?.message ?? 'Something went wrong. Try again.' }), { status: p?.status ?? 500, headers: { ...cors(r), 'content-type': 'application/problem+json' } as HeadersInit })
    }
  })
}
const opt = { auth: { persistSession: false, autoRefreshToken: false } }
export const admin = () => createClient(env('SUPABASE_URL'), env('ECC_SERVICE_KEY') || env('SUPABASE_SERVICE_ROLE_KEY'), opt)
/** The caller, checked with the auth server, plus a client limited to what they may see. */
export async function executive(r: Request, ws: unknown): Promise<{ id: string; db: SupabaseClient; token: string }> {
  if (typeof ws !== 'string' || !/^[0-9a-f-]{36}$/i.test(ws)) throw new Problem(400, 'workspace', 'A workspace is required')
  const token = (r.headers.get('authorization') ?? '').replace(/^Bearer /i, '')
  const { data } = await admin().auth.getUser(token)
  if (!data.user) throw new Problem(401, 'sign-in', 'Sign in again')
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { ...opt, global: { headers: { authorization: `Bearer ${token}` } } })
  const { data: m } = await db.from('ecc_members').select('role').eq('workspace_id', ws).eq('user_id', data.user.id).maybeSingle()
  if (m?.role !== 'executive') throw new Problem(403, 'role', 'Only executives can do this')
  return { id: data.user.id, db, token }
}

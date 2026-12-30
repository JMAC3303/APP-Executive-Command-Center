// Records an invitation as the calling executive, then sends the sign-up email.
import { admin, env, executive, Problem, serve } from '../_shared/http.ts'
serve(async (r, b) => {
  const { db } = await executive(r, b.workspace_id), email = String(b.email ?? '').trim().toLowerCase(), name = String(b.display_name ?? '').trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name) throw new Problem(422, 'details', 'Enter a name and a valid email address')
  if (!env('ECC_APP_URL')) throw new Problem(503, 'not-configured', 'The server secret ECC_APP_URL is not set')
  const { error } = await db.from('ecc_invites').insert({ workspace_id: b.workspace_id, email, display_name: name, role: b.role, can_view_finance: !!b.can_view_finance })
  if (error) throw error.code === '23505' ? new Problem(409, 'exists', 'That address was already invited') : new Problem(422, 'details', 'The invitation could not be saved')
  const { error: e } = await admin().auth.admin.inviteUserByEmail(email, { redirectTo: env('ECC_APP_URL') })
  // Someone who already has an account simply joins the next time they sign in.
  if (e && !/already|registered|exists/i.test(e.message)) { await db.from('ecc_invites').delete().eq('workspace_id', b.workspace_id).eq('email', email); throw new Problem(502, 'email', 'The invitation email could not be sent') }
  return { ok: true }
})

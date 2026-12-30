import { afterEach, expect, it, vi } from 'vitest'
import { createVerify, generateKeyPairSync } from 'node:crypto'
// @ts-ignore: server code, checked by Deno
import { PROVIDERS } from '../../supabase/functions/_shared/providers.ts'
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const env = (k: string) => k === 'ECC_GOOGLE_SERVICE_ACCOUNT' ? JSON.stringify({ client_email: 'a@example.test', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }) : ''
afterEach(() => vi.unstubAllGlobals())
it('signs in to Google Drive with read-only access and follows every page', async () => {
  const asked: URL[] = []
  vi.stubGlobal('fetch', async (u: string, o: RequestInit) => {
    if (u.includes('/token')) { const [h, b, s] = (o.body as URLSearchParams).get('assertion')!.split('.'); expect(createVerify('RSA-SHA256').update(`${h}.${b}`).verify(publicKey, s, 'base64url')).toBe(true); expect(JSON.parse(Buffer.from(b, 'base64url').toString()).scope).toBe('https://www.googleapis.com/auth/drive.metadata.readonly'); return Response.json({ access_token: 'T' }) }
    expect((o.headers as Record<string, string>).authorization).toBe('Bearer T'); const q = new URL(u); asked.push(q); const second = q.searchParams.has('pageToken')
    return Response.json({ files: [{ id: second ? '2' : '1', name: 'Doc', webViewLink: 'https://docs.google.com/x', modifiedTime: '2030-01-01T00:00:00Z' }], ...(second ? {} : { nextPageToken: 'n' }) })
  })
  expect((await PROVIDERS.google_drive({ folders: 'F_1' }, env)).map((i: { external_id: string }) => i.external_id)).toEqual(['1', '2']); expect(asked[0].searchParams.get('q')).toBe("'F_1' in parents and trashed = false")
})
it('refuses a folder ID that could change the search', async () => { vi.stubGlobal('fetch', async () => Response.json({ access_token: 'T' })); await expect(PROVIDERS.google_drive({ folders: "x' or 'y" }, env)).rejects.toThrow('not a folder ID') })

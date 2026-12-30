# Put it online

Choose the Supabase project first. That is a leadership decision: a new project keeps this data apart from other apps, a shared one reuses existing accounts. Every table and function here starts with `ecc`, so sharing is possible.

## 1. Database

New project:

```bash
supabase link --project-ref YOUR_REF
```

```bash
supabase db push
```

Shared project: do not run `db push` from here, because its migration history belongs to another repository. Add the two files in `supabase/migrations` to that repository and release them its usual way.

## 2. Accounts

In Supabase, under Authentication:

- Set the site URL and add your app address to the redirect URLs.
- Set the minimum password length to 12.
- In a new project, turn off public sign-ups. In a shared project other apps may need them. Someone without an invitation sees no workspace and no data either way.
- Set up your own email sender. The built-in one is limited and meant for testing.

## 3. Server functions and secrets

Copy `supabase/functions/.env.example` to `supabase/functions/.env`, fill in what you use, then:

```bash
supabase secrets set --env-file supabase/functions/.env
```

```bash
supabase functions deploy ecc-sync ecc-assistant ecc-invite --no-verify-jwt
```

`--no-verify-jwt` is intended. Each function checks the caller itself, and the scheduler has no user account.

| Name | Needed for |
|---|---|
| `ECC_ALLOWED_ORIGINS` | Everything. The app address, comma-separated if several |
| `ECC_APP_URL` | Invitations |
| `ECC_SYNC_WORKSPACE_ID` | Sync. The ID printed in step 5 |
| `ECC_CRON_SECRET` | Scheduled sync. A long random value |
| `ECC_SLACK_TOKEN` | Slack bot token with `channels:history` and `users:read` (`groups:history` for private channels). Invite the bot to each channel |
| `ECC_CLICKUP_TOKEN` | ClickUp personal token |
| `ECC_GITHUB_TOKEN` | Fine-grained token, read-only for issues and pull requests |
| `ECC_GHL_TOKEN` | GoHighLevel private integration, read-only for opportunities |
| `ECC_GOOGLE_SERVICE_ACCOUNT` | Service account key as one line of JSON. Share each folder with its email address |
| `ECC_AI_PROXY_URL`, `ECC_AI_MODEL` | Assistant. Full address of the Deeply Smart `ai-proxy` chat completions endpoint, and a model name it accepts. The proxy must accept sign-ins from this Supabase project |

## 4. The app

[![Deploy to DigitalOcean](https://www.deploytodo.com/do-btn-blue.svg)](https://cloud.digitalocean.com/apps/new?repo=https://github.com/JMAC3303/APP-Executive-Command-Center/tree/main)

The button reads `.do/deploy.template.yaml` and creates a static site. Fill in the two values below before creating it. Neither is secret. They are built into the app, so redeploy after changing one. To deploy on every push, connect the repository through GitHub in the app's source settings. Any other static host works too: build, then publish `dist`.

| Name | Value |
|---|---|
| `VITE_SUPABASE_URL` | Project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Publishable key, never the secret key |

```bash
npm ci && npm run build
```

## 5. Create the workspace

Keep the private plan file outside git, in `private/plan.json`. The secret key stays on your computer.

```bash
SUPABASE_URL=https://YOUR_REF.supabase.co SUPABASE_SECRET_KEY=... npm run bootstrap -- --data private/plan.json --app https://YOUR_APP --exec "NAME:EMAIL" --exec "NAME:EMAIL"
```

Or use the guided version, which asks for each item and keeps the key hidden: `npm run setup -- https://YOUR_REF.supabase.co https://YOUR_APP`

It prints the workspace ID and a one-time link for each person. Each link lets its holder set the password, so send it privately. Running it again with the same name changes nothing.

## 6. Scheduled sync

Set `ECC_SYNC_WORKSPACE_ID`, turn on connections in the app, and enable the `pg_cron` and `pg_net` extensions. Save the scheduler secret in Vault under the name `ecc_cron_secret`, then run:

```sql
select cron.schedule('ecc-sync', '*/15 * * * *', $$
  select net.http_post(
    url := 'https://YOUR_REF.supabase.co/functions/v1/ecc-sync',
    headers := jsonb_build_object('content-type', 'application/json', 'x-ecc-cron',
      (select decrypted_secret from vault.decrypted_secrets where name = 'ecc_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 60000)
$$);
```

Each connection still follows its own interval, so this only checks what is due.

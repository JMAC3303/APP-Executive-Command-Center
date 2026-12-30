# LIFE OS leadership

A private workspace for running the company plan: a four-panel dashboard, a recalculating financial model, sales, products, decisions, tasks, reviews and an approved official plan.

**This repository is public.** It holds code and invented sample data only. Never commit the real plan, client names, agreements or keys. `/private/` and `*.plan.json` are ignored by git for that purpose.

- [Put it online](docs/DEPLOY.md)
- [How it is built, and what is left](docs/PLAN.md)

## Run it on your computer

Needs Node 22, Docker and the Supabase CLI.

```bash
npm install
```

```bash
supabase start
```

Copy `.env.example` to `.env.local` and fill in the two values that `supabase start` prints. Then create the demonstration workspace, using the secret key it prints. It gives you one sign-in link per person.

```bash
SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SECRET_KEY=... npm run bootstrap -- --demo --app http://127.0.0.1:5310 --exec "Avery:avery@example.test" --exec "Blake:blake@example.test"
```

```bash
npm run dev
```

## Tests

`npm test` covers the financial model, the layout rules and the CSV import. The other two need the local stack and `ECC_TEST_URL`, `ECC_TEST_PUBLISHABLE_KEY` and `ECC_TEST_SECRET_KEY`. They refuse to run against anything but this computer.

- `docs/LEADERSHIP.md` is the guide for the people who use it.
- `npm run test:db`: permissions, workspace separation, sync, assistant and invitations. The sync and assistant tests need the values in `tests/functions.env.example`.
- `npm run test:e2e`: two people in two browsers, plus tablet and phone sizes. Needs Playwright.

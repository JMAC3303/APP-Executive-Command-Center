# How it is built, and what is left

## Rules the code keeps

- **Money is calculated, never stored as a result.** `src/engine/model.ts` works every month out from the assumptions. Missing cash or founder pay stays missing, never zero.
- **Forecast and actual are separate.** Actuals come only from invoices, payments, expenses, balances and client records.
- **The database decides permissions.** Every table has row-level security. Finance needs an executive, or a person given finance access.
- **Nothing is overwritten silently.** Every save carries the version it was based on. If someone changed the same field, the app asks.
- **Drafts are not the plan.** Only an executive's approval makes a version official. A setting can require the second executive.
- **Sync and AI cannot edit the plan.** Synced items sit in their own table. Suggestions must cite real records and stay proposals.
- **Church members' personal information is not collected here.** The app tracks privacy requirements only.

## Who sees what

| | Executive | Manager | Viewer |
|---|---|---|---|
| Tasks, decisions, products, clients | Edit | Edit | Read |
| Client billing, product budgets, milestone payments | Edit | Edit | Read |
| Forecasts, records, agents, referrals, capacity | Edit | Only if given finance access, read-only | Only if given finance access, read-only |
| Approvals, targets, invitations, connections | Yes | No | No |

## Status

| Part | State |
|---|---|
| Dashboard, finance, sales, products, decisions, tasks, reviews, capacity, comments, history, plan versions | Built and tested locally |
| Slack, ClickUp, GitHub, GoHighLevel sync | Built. Tested against stand-ins, not the real services. Needs tokens |
| Google Drive sync | Built. Tested against a stand-in, not the real service. Needs a service account |
| Assistant | Built. Tested against a stand-in. Needs the AI proxy |
| Accounting software | CSV import only. No live connection |
| Reminders by email or phone | Not built. Alerts appear in the app |
| Webhooks | Not built. Sync runs on a schedule or on demand |

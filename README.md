# ClientSphere CRM

ClientSphere is a multi-tenant sales workspace for leads, contacts, companies, opportunities, and follow-ups. It includes a five-stage pipeline, a CSV import wizard, a timeline for calls, emails, meetings and tasks, and weighted forecasts for managers.

**[Submission PDF](output/pdf/ClientSphere-CRM-Submission.pdf)** · **[Architecture and ER diagrams](docs/ARCHITECTURE.md)** · **[API reference](docs/openapi.json)** · **[Assessment evidence](#assessment-evidence)**

![ClientSphere sales pipeline with five seeded opportunities](docs/client-sphere-pipeline.png)

## What you can do

- **Sales** — convert leads, share opportunities, move deals through the pipeline, and record tasks, calls, emails, and meetings.
- **Marketing** — preview CSV validation, review duplicates, and import eligible leads.
- **Managers** — review team forecasts, weighted pipeline value, win rate, and sales velocity.
- **Administrators** — configure follow-up rules, retry failed jobs, and review audit history.

The stack uses Next.js, TypeScript and TanStack Query for the portal, Express and PostgreSQL for CRM operations, and FastAPI for import processing and forecasts. Docker Compose also includes a Redis-backed BullMQ worker.

## Open the local demo

Open [ClientSphere](http://127.0.0.1:43980/). The seeded organization is **Northstar Studio**. For the preconfigured Windows demo, these synthetic accounts use `ClientSphereDemo2026!`.

| Role | Sign-in email | What to try |
| --- | --- | --- |
| Sales representative | sales@clientsphere.test | Move a deal, convert a lead and log activity |
| Sales manager | manager@clientsphere.test | Review team pipeline and monthly forecast |
| Marketing | marketing@clientsphere.test | Validate and import lead lists |
| Support | support@clientsphere.test | Log activity on a shared opportunity |
| Administrator | admin@clientsphere.test | Configure rules, inspect jobs and view audit history |

### Demo walkthrough

1. Sign in as sales and open **Pipeline**. Select **Meridian onboarding** and move it to **Qualified**. The demo's follow-up rule creates a task. Reopen the opportunity after the worker runs to see it in the activity timeline.
2. Open **Leads**, select **Samira Patel**, and convert the lead. ClientSphere creates or reuses the company and contact and opens an opportunity.
3. Open **Imports** and load [the sample CSV](samples/leads.csv). Preview the valid, duplicate and invalid rows, then commit the eligible leads.
4. Switch to the manager account and open **Forecast**. Compare the weighted pipeline with the stage of the opportunity you moved.
5. Switch to the administrator account and open **Automation** to see the follow-up execution and audit records.

## Run and verify

On Windows, add Node.js 20.20+, PostgreSQL 16 tools, Python 3.12 and uv to PATH. The local scripts create a dedicated PostgreSQL instance on port 55440 and keep database data, caches and the Python environment in the project directory.

```powershell
git clone https://github.com/nikhidev/ClientSphere-CRM.git
Set-Location .\ClientSphere-CRM
.\scripts\setup-local.ps1
.\scripts\start-local.ps1
```

Use `.\scripts\stop-local.ps1` to stop the application services. A manual setup can supply the values from `.env.example`, install npm and Python dependencies, and run `npm run migrate` and `npm run seed`. The local starter expects the Python virtual environment under `.runtime/venv`.

For Docker, supply the Compose values in `.env`, then run `docker compose up -d --build` and `docker compose run --rm api node db/seed.mjs`. The Compose topology includes Redis and BullMQ. The Windows workflow uses the same durable job records and delivery function through a local PostgreSQL poller.

```powershell
npm.cmd run typecheck
.runtime\venv\Scripts\python.exe -m pytest -q python
npm.cmd run test:api
$env:PLAYWRIGHT_BROWSERS_PATH = "$PWD/.runtime/playwright"
npm.cmd exec playwright install chromium
node --env-file=.env node_modules/@playwright/test/cli.js test
npm.cmd run build
```

Start the API and intelligence service before running the integration and browser tests. See the [architecture and ER diagrams](docs/ARCHITECTURE.md), [OpenAPI](docs/openapi.json), [Postman collection](docs/ClientSphere.postman_collection.json), and [incident review](docs/INCIDENT-REVIEW.md).

The local run passed TypeScript, the production build, one PostgreSQL-backed API scenario, three pytest tests, and two Playwright tests. The API checks covered tenant and team isolation, manager reassignment, restricted financial fields, duplicate imports and conversion, webhook replay, and automation retries. A backup restore recovered the demo organization and all five seeded opportunities. The Node production dependency audit reported zero known vulnerabilities. Logs and screenshots are in output/evidence/.

## Assessment evidence

| # | Assessment | Evidence and remaining work |
| --- | --- | --- |
| 01 | CRM frontend | Next.js, TypeScript and Tailwind pipeline, record views, import wizard, timeline and manager forecast. |
| 02 | CRM APIs | Express routes for record creation, reads and role-checked edits, lead conversion, tasks, automation and webhooks. Full record deletion remains. |
| 03 | Relational model | PostgreSQL tenant-scoped records, affiliations, opportunity teams, custom field JSON, activities and audit history. |
| 04 | Access control | JWT refresh and revocation, role checks, team/ownership scopes, sharing, financial field restrictions and admin audit access. |
| 05 | Python lead processing | Validation, normalization, duplicate detection, import preview and deterministic lead scoring. Scores use fixed documented weights. |
| 06 | FastAPI sales intelligence | Stage counts, weighted forecast, win rate and velocity using documented probabilities and formulas. |
| 07 | Automation | Stage and value rules produce durable, delayed follow-ups; job history, retry and deduplicated delivery. |
| 08 | Integrations | Signed inbound lead, call, email and meeting events and replay handling. Outbound provider connections remain. |
| 09 | Docker | Definitions for web, API, intelligence, PostgreSQL, Redis and workers. Container execution remains to be verified. |
| 10 | Git collaboration | GitHub repository and review template. PR approvals, code ownership and branch protection remain. |
| 11 | CI/CD | GitHub workflow for build, tests, audit and container builds. Hosted runs, image publishing and release evidence remain. |
| 12 | Test strategy | PostgreSQL-backed Supertest scenario, pytest and Playwright suites. Expanded component and performance coverage remains. |
| 13 | API documentation | OpenAPI reference, Postman examples and FastAPI-generated docs. |
| 14 | Deployment | HTTPS edge overlay, private data services and backup/restore scripts. A hosted environment, DNS and monitoring evidence remain. |
| 15 | Incident simulation | Local incident review and regressions for duplicate imports, job retry and forecast correctness. Hosted latency drills remain. |

Local verification is complete for the checks above. Docker runtime, external provider connections, and public deployment still require verification.

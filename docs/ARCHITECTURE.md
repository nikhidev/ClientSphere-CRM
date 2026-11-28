# Architecture

```mermaid
flowchart LR
  Browser -->|Same-origin cookie| Next
  Next -->|REST rewrite| Express
  Express -->|Transactions| PostgreSQL
  Express -->|Authenticated bounded data| FastAPI
  PostgreSQL -->|Durable job rows| Worker
  Worker -->|Compose dispatch| Redis
  Worker -->|Idempotent task writes| PostgreSQL
```

Express owns accounts, deals, relationships, workflow state and audit records. FastAPI processes bounded input and holds no customer state. PostgreSQL provides organization-scoped foreign keys and row locks. The local worker polls PostgreSQL. The Compose worker dispatches through BullMQ and Redis while PostgreSQL remains the source of truth for due times, retries and outcomes.

```mermaid
erDiagram
  ORG ||--o{ MEMBER : contains
  MEMBER ||--o{ LEAD : owns
  MEMBER ||--o{ CONTACT : owns
  COMPANY ||--o{ AFFILIATION : includes
  CONTACT ||--o{ AFFILIATION : holds
  LEAD |o--o| OPPORTUNITY : converts
  MEMBER ||--o{ OPPORTUNITY : owns
  OPPORTUNITY ||--o{ OPPORTUNITY_TEAM : shares
  MEMBER ||--o{ OPPORTUNITY_TEAM : joins
  OPPORTUNITY ||--o{ ACTIVITY : records
  RULE ||--o{ JOB : schedules
  OPPORTUNITY ||--o{ JOB : triggers
  ORG ||--o{ AUDIT : retains
```

## Access and integrity

Sales, marketing and support users see owned records or explicitly shared opportunities. Managers see their team's records plus direct shares. Administrators see records in their own organization. Companies are tenant-wide and linked contacts retain their own access checks. Sales roles can update opportunities. Marketing can create and edit leads and contacts. Support can log activities on shared opportunities. Opportunity values and custom fields are omitted from support and marketing responses. The administrator controls rules, job retries and audit access.

Lead conversion takes a row lock, creates or reuses a contact and company, writes the deal and relationship, and records an audit event in one transaction. The same conversion returns the existing opportunity ID. Stage changes and eligible job scheduling share a transaction. Job delivery locks the pending job and uses a unique external activity key.

## Forecast assumptions

Open values are weighted at 10% for New, 35% for Qualified and 70% for Proposal, then grouped by expected close month. Win rate is won divided by won plus lost. Sales velocity is open deal count times win rate times the average won value divided by average won cycle days. The service returns no velocity if the observed cycle is shorter than a day. Scores use a 30-point base, a source weight and 15 points for a non-personal email domain.

## Deployment

A VM deployment uses Compose with the edge overlay and a configured DNS name. Set real secrets, keep the database and Redis on the internal network, keep demo accounts out of the hosted database, and set COOKIE_SECURE=true. Start the stack from the project root with `docker compose -f compose.yaml -f deploy/edge.yaml up -d --build`. Use container health, request IDs and structured logs to trace failures. Connect logs and uptime checks to the authorized monitoring service.

Use PostgreSQL custom-format backups and verify a restore into a separate database. Store backups on encrypted storage. The public VM, DNS and monitoring provider require an authorized deployment destination.

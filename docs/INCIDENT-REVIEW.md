# CRM incident review

The integration scenario uses synthetic records in two organizations and two sales teams.

- **Duplicate import**. Two requests submit the same normalized address concurrently. Only one insert succeeds because the organization and email are a unique key. Correct invalid rows using the preview report and retry the corrected CSV.
- **Wrong lead assignment**. Compare the member's organization and team against the previous owner in audit history. The API checks tenant, team, role and open status before changing ownership.
- **Failed automation**. The test marks a job exhausted, confirms salesperson retry is denied and administrator retry is allowed, and then dispatches the same job twice. The job transaction and unique activity key produce one follow-up.
- **Inaccurate forecast**. Compare amount, stage and expected close month with the displayed probability. The test independently checks the amount after a New to Qualified transition.
- **Slow record queries**. Use request IDs and latency logs, then inspect PostgreSQL query plans for the organization and ownership filters. Scope the query, favor indexed access and retain pagination. Production load and latency evidence require hosted measurement.

# Day 10 — Scheduled Workflows

## Practice workflow

`Schedule Trigger → Edit Fields`

The Schedule Trigger was set to run every minute for a quick local test. Edit Fields produced:

- `reportName` (String): `Daily Lead Summary`
- `runAt` (String expression): `{{ $now.toISO() }}`
- `status` (String): `Scheduled`

The workflow was manually executed from the canvas and both nodes succeeded. It was then published with the one-minute interval. A new successful execution appeared in the **Executions** view without clicking Execute, confirming that the schedule starts runs automatically after publishing.

## Safe test cleanup and daily schedule

After confirming the automatic run, the workflow was unpublished so the every-minute test would stop. The trigger was then configured for **Days**, every `1` day, at hour `9` and minute `0`. n8n showed the workflow timezone as `Asia/Dhaka (UTC+06:00)`.

The daily 9:00 schedule was configured but left unpublished; an actual daily execution was not tested. Publish the workflow to enable that schedule. A Schedule Trigger can also be run manually from the canvas during development.

## Concepts practiced

- A Schedule Trigger starts a workflow on a recurring interval.
- A manual canvas execution is useful for checking downstream node configuration.
- The recurring schedule runs automatically only while the workflow is published/active.
- Test with a short interval, confirm the scheduled execution in **Executions**, then unpublish or change to the intended cadence to prevent unwanted frequent runs.
- Set the workflow timezone intentionally; this exercise used Asia/Dhaka.

Day 10 is complete. No workflow export was added.

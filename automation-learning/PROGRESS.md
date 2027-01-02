# Progress

Environment verified on 2026-12-24. n8n 3.7.5 is running on 127.0.0.1:5678 and its health endpoint returned OK. Container-to-Ollama connectivity was verified using host networking.

| Day | Status | Notes |
| --- | --- | --- |
| 1 | Complete | Manually ran both IF branches, exported and imported the workflow. Practiced manual triggers, Edit Fields, JSON types and expressions. |
| 2 | Complete | Split student items, calculated minutes, tested both IF branches and aggregated matching students into a summary. |
| 3 | Complete | Practiced dynamic expressions, conditional values, nested JSON, array mapping and defaults; tested changed inputs. |
| 4 | Complete | Tested Filter and IF routing, status fields and the 2-hour boundary. |
| 5 | Complete | Used Loop Over Items with batch sizes 2 and 3, aggregated five processed orders, then combined the result with the original data. |
| 6 | Complete | Practiced GET and POST, a query parameter, an Accept header, a JSON body and mapping API response fields. |
| 7 | Complete | Tested a POST webhook with both the temporary Test URL and the published Production URL. Mapped request body fields and returned them with Respond to Webhook. |
| 8 | Complete | Tested Basic Auth success and 401 without credentials, then Header Auth with a Bearer token and removed the token from downstream output. |
| 9 | Complete | Designed lead-score routing with Priority and Standard actions, then tested both branches and the 70/69 threshold boundary. |
| 10 | Complete | Tested a published every-minute Schedule Trigger through Executions, then unpublished and configured a daily 9:00 Asia/Dhaka schedule. |
| 11 | Complete | Routed an intentional HTTP 503 to an error branch, mapped a compact error summary, and compared Continue with Stop Workflow. |
| 12 | Complete | Confirmed a POST with JSON and an Idempotency-Key echo, configured retries (3 tries, 1000 ms wait), and completed the 503 retry and 5-second timeout tests. |
| 13 | Complete | Called a child workflow from a parent, mapped typed orderId/amount inputs, returned processed/status fields, and confirmed a second input pair. |
| 14 | Complete | Connected Basic LLM Chain to local Ollama with llama3.2:3b and confirmed both English and Bengali responses. |
| 15–20 | Pending | Update individual days after practice. |

Day 1 export is in [workflows/day-01-student-learning.json](workflows/day-01-student-learning.json). See [notes/day-01.md](notes/day-01.md).

Day 2 practice notes are in [notes/day-02.md](notes/day-02.md). The workflow was tested in the local editor. A Day 2 JSON export has not been added to the repository.

Day 3 practice notes are in [notes/day-03.md](notes/day-03.md). The workflow was tested in the local editor. No Day 3 export is included.

Day 4 practice notes are in [notes/day-04.md](notes/day-04.md). No Day 4 workflow export is included.

Day 5 practice notes are in [notes/day-05.md](notes/day-05.md). The workflow was tested in the local editor. No Day 5 export is included.

Day 6 practice notes are in [notes/day-06.md](notes/day-06.md). No Day 6 workflow export is included.

Day 7 practice notes are in [notes/day-07.md](notes/day-07.md). The local POST webhook succeeded with both Test and Production URLs. No Day 7 workflow export is included.

Day 8 practice notes are in [notes/day-08.md](notes/day-08.md). Basic Auth and Header Auth were tested; no credential values or workflow export are included.

Day 9 practice notes are in [notes/day-09.md](notes/day-09.md). Both lead-routing branches and the inclusive score boundary were tested. No Day 9 workflow export is included.

Day 10 practice notes are in [notes/day-10.md](notes/day-10.md). The published every-minute schedule was confirmed in Executions; the daily 9:00 Asia/Dhaka schedule is configured but unpublished. No Day 10 workflow export is included.

Day 11 practice notes are in [notes/day-11.md](notes/day-11.md). An HTTP 503 was captured on an error output and summarized; Stop Workflow behavior was compared. A separate Error Trigger workflow was not configured.

Day 12 practice notes are in [notes/day-12.md](notes/day-12.md). The successful POST, retry configuration and retry/timeout tests were completed.

Day 13 practice notes are in [notes/day-13.md](notes/day-13.md). The parent called the child workflow with two input pairs and received the child's mapped output. No workflow export is included.

Day 14 practice notes are in [notes/day-14.md](notes/day-14.md). The local Ollama model returned both English and Bengali responses from n8n. No workflow export is included.

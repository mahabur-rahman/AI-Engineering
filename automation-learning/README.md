# Automation Engineering with n8n

Local learning environment for 20 active study days. This directory is independent of the NestJS app and its PostgreSQL Compose setup. No paid APIs or cloud services are required.

## Start and stop

On Ubuntu with Docker Engine and Compose installed, from the repository root run

```bash
docker compose -f automation-learning/docker-compose.yml up -d
docker compose -f automation-learning/docker-compose.yml ps
```

Open http://localhost:5678 and create the local owner account on first launch. The SQLite database, credentials and encryption key persist in the named Docker volume `automation-learning_n8n_data`.

The first start downloads the pinned n8n image. Confirm readiness with

```bash
curl -fsS http://127.0.0.1:5678/healthz
```

```bash
docker compose -f automation-learning/docker-compose.yml stop
```

Use `start` to resume. `down` removes the container but retains the named volume. Avoid `down -v` if you want to keep workflows and credentials.

## Local Ollama

This Linux setup uses host networking. n8n listens on 127.0.0.1:5678 and can reach the host's existing Ollama at http://127.0.0.1:11434. In n8n, create an Ollama credential with that base URL and select an installed model such as `llama3.2:3b` when ready. No API key is needed for the local instance. The Ollama Chat Model node can use this credential. For embeddings, select the installed `nomic-embed-text` model.

Host networking shares the host network namespace. This configuration is intended for Linux and local learning. No public tunnel or external port forwarding is configured. Do not change the bind address to a public interface without planning access controls.

## Environment

The Compose file runs one n8n Community Edition container with the default SQLite database. The image is pinned to `n8nio/n8n:3.7.5`. The image is the only additional software required for n8n. Existing project dependencies and Docker services are unchanged.

Environment verification on 2026-12-24 confirmed Docker Engine 29.10.2, Compose 5.8.1, valid Compose configuration, Ollama 0.32.15 and host-network container access to Ollama. The n8n 3.7.5 container started successfully, listened on 127.0.0.1:5678 and returned `{"status":"ok"}` from its health endpoint. The n8n editor and Ollama credential setup remain for the learner.

See [ROADMAP.md](ROADMAP.md) for the study plan and [PROGRESS.md](PROGRESS.md) for progress. Store notes in `notes/`, sanitized workflow exports in `workflows/`, and project work in `projects/`. Remove credentials and private data before sharing workflow exports.

Day 1 is complete. The [notes](notes/day-01.md) and [workflow export](workflows/day-01-student-learning.json) cover manual execution, expressions and IF branches.

Day 2 is complete. The [practice notes](notes/day-02.md) cover splitting items, filtering, aggregation and summary expressions. See [PROGRESS.md](PROGRESS.md) for the current study status.

Day 3 is complete. The [practice notes](notes/day-03.md) cover dynamic expressions, nested data, arrays and fallback values.

Day 4 is complete. The [practice notes](notes/day-04.md) cover Filter, IF branches and boundary testing.

Day 5 is complete. The [practice notes](notes/day-05.md) cover Loop Over Items, batch sizing, Aggregate and Merge.

Day 6 is complete. The [practice notes](notes/day-06.md) cover HTTP methods, query parameters, headers, JSON request bodies and response mapping.

Day 7 is complete. The [practice notes](notes/day-07.md) cover webhook request bodies, Edit Fields mapping, Respond to Webhook, and testing with Test and Production URLs.

Day 8 is complete. The [practice notes](notes/day-08.md) cover Basic Auth, Header Auth with a Bearer token, credential storage, 401 behavior, and excluding token fields from downstream output.

Day 9 is complete. The [practice notes](notes/day-09.md) cover lead-routing design, branch-specific follow-up actions, and tests for both branches and the score threshold boundary.

Day 10 is complete. The [practice notes](notes/day-10.md) cover Schedule Trigger intervals, a published automatic run, timezone, and safe cleanup of a frequent test schedule.

Day 11 is complete for node-level failure handling. The [practice notes](notes/day-11.md) cover routing a 503 to an error output, building a compact error summary, and comparing Continue with Stop Workflow. A separate Error Trigger workflow remains a possible extension.

Day 12 is complete. The [practice notes](notes/day-12.md) cover a successful POST with a JSON body and idempotency-key header, retry settings, a 503 retry test, and a 5-second timeout test.

Day 13 is complete. The [practice notes](notes/day-13.md) cover a typed child workflow input schema, calling it from a parent, mapping data between the two, and confirming the returned result with two input sets.

Day 14 is complete. The [practice notes](notes/day-14.md) cover connecting a Basic LLM Chain to local Ollama and testing English and Bengali responses with `llama3.2:3b`.

## Troubleshooting

```bash
docker compose -f automation-learning/docker-compose.yml logs --tail=100 n8n
curl -fsS http://127.0.0.1:5678/healthz
curl -fsS http://127.0.0.1:11434/api/version
```

If port 5678 is occupied, stop the conflicting service or change `N8N_PORT` in the Compose file and use the corresponding local URL. Keep one model request at a time on an 8 GB CPU-only machine. Model speed and memory depend on the installed model and other running applications.

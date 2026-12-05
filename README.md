# Self-Healing CI/CD Triage Agent

An automated CI/CD triage system that listens for failed GitHub Actions workflows, diagnoses bugs using Gemini, verifies fixes inside an isolated Docker sandbox, and waits for human-in-the-loop approval before opening a Pull Request.

<div align="center">

# 🛠️ Self-Healing CI/CD Triage Agent

**When your CI breaks, an AI agent finds the bug, proves the fix in a sandbox, and opens a PR once you approve.**

![Node.js](https://img.shields.io/badge/Node.js-20+-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-ESM-3178C6?logo=typescript&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![LangGraph](https://img.shields.io/badge/LangGraph-agent-1C3C3C)
![Gemini](https://img.shields.io/badge/Google-Gemini-4285F4?logo=google&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-sandboxed-2496ED?logo=docker&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-persisted-4169E1?logo=postgresql&logoColor=white)

</div>

---

## 📖 Overview

Broken builds waste developer time. Most of the time the fix is small, but someone still has to read the logs, find the cause, patch it and re-run the tests.

This project automates that loop **safely**:

1. It listens for failed GitHub Actions runs.
2. Gemini diagnoses the failure and writes a fix.
3. The fix is tested inside a locked-down Docker container.
4. A **human reviews and approves** it in a dashboard.
5. Only then is a branch created and a Pull Request opened.

> **Nothing is ever written to your repository without human approval.**

---

## ✨ Features

* 🔔 **Webhook-driven:** reacts automatically to failed `workflow_run` events, with HMAC-SHA256 signature verification.
* 🧠 **LLM diagnosis:** Gemini (via LangChain) returns a root cause, target file and complete fixed file as schema-validated structured output (Zod).
* 🔁 **Self-correcting loop:** if the sandbox tests still fail, the failure output is fed back to the model for another try (max 3 attempts).
* 🔒 **Isolated verification:** patches run in a Docker container with **no network**, 512 MB memory and 1 CPU, with a 60-second timeout.
* 👤 **Human-in-the-loop:** a dashboard shows the root cause, execution traces, proposed code and test logs before you approve or reject.
* 🌿 **Automatic PRs:** approval creates `ai-fix/run-<id>`, commits the fix and opens a PR against the failing branch.
* 🗂️ **Full audit trail:** every step of every run is stored as a trace in PostgreSQL.

---

## 🏗️ Architecture

```text
GitHub Actions failure
        │  webhook (via Smee.io in dev)
        ▼
 Express server ──► fetchContext ──► diagnoseAndPatch ──► verifyInSandbox
        │                                  ▲                    │
        │                                  └── retry (max 3) ───┤ tests fail
        │                                                       │ tests pass
        ▼                                                       ▼
   PostgreSQL  ◄──────────────────────────────────  AWAITING_APPROVAL
        ▲
        │  GET /api/runs
   Dashboard (HTML) ── Approve ──► fix branch + Pull Request
                    └─ Reject  ──► patch discarded
```

### The agent pipeline (LangGraph)

| Node | What it does |
| --- | --- |
| `fetchContext` | Pulls up to 6 `.js`, `.ts` and `.json` files from the failing branch via the GitHub API |
| `diagnoseAndPatch` | Asks Gemini for `rootCause`, `targetFile` and `proposedContent` (retries include the previous test output) |
| `verifyInSandbox` | Clones the branch, applies the patch, runs `npm test` in Docker, then routes to END on pass or on the 3rd failure, otherwise back to `diagnoseAndPatch` |

### Run lifecycle

| Status | Meaning |
| --- | --- |
| `RUNNING` | The agent is fetching, diagnosing or testing |
| `AWAITING_APPROVAL` | A patch passed the sandbox and needs a human decision |
| `APPROVED` | A PR was opened (`fix_pr_url` is stored) |
| `REJECTED` | A human discarded the patch |
| `FAILED` | No passing patch after 3 attempts, or an error occurred |

---

## 🧰 Tech Stack

| Layer | Technology |
| --- | --- |
| Backend | Node.js, Express 5, TypeScript (ESM, run with `tsx`) |
| AI orchestration | LangChain, LangGraph, Google Gemini (`@langchain/google-genai`) |
| Validation | Zod |
| GitHub integration | Octokit |
| Sandbox | Docker (`node:20-alpine`) |
| Database | PostgreSQL |
| Frontend | Standalone HTML/CSS/JS dashboard |
| Webhook forwarding | Smee.io |

---

## 📁 Project Structure

```text
Self-Healing-CI-CD-Triage-Agent/
├── client/
│   └── triage-dashboard.html   # Human-in-the-loop dashboard
├── server/
│   ├── src/
│   │   ├── index.ts            # Express API and GitHub webhook handler
│   │   ├── agent.ts            # LangGraph pipeline: fetch, diagnose, verify, retry
│   │   ├── sandbox.ts          # Isolated Docker test runner
│   │   └── db.ts               # PostgreSQL schema and trace logging
│   ├── package.json
│   └── tsconfig.json
├── .gitignore
└── README.md
```

---

## 🚀 Getting Started

### Prerequisites

* Node.js 20+
* Docker (running)
* PostgreSQL
* `git` available on the host (the sandbox uses it to clone)
* A GitHub personal access token that can read repository contents and create branches and pull requests
* A Gemini API key

### 1. Clone and install

```bash
git clone https://github.com/aliafiya07/Self-Healing-CI-CD-Triage-Agent.git
cd Self-Healing-CI-CD-Triage-Agent/server
npm install
```

### 2. Configure environment variables

Create `server/.env`:

```env
PORT=4000
DATABASE_URL=postgres://user:password@localhost:5432/triage
GITHUB_TOKEN=ghp_your_token
GITHUB_WEBHOOK_SECRET=a_long_random_string
GEMINI_API_KEY=your_gemini_key
```

| Variable | Purpose |
| --- | --- |
| `PORT` | API port (defaults to `4000`) |
| `DATABASE_URL` | PostgreSQL connection string |
| `GITHUB_TOKEN` | Used to read files, create branches and open PRs |
| `GITHUB_WEBHOOK_SECRET` | Must match the secret set on the GitHub webhook |
| `GEMINI_API_KEY` | Google Gemini API key |

> ⚠️ `.env` is in `.gitignore`. Never commit it.

### 3. Create the database

```bash
createdb triage
```

The `triage_runs` table is created automatically on first start.

### 4. Start the server

```bash
npx tsx src/index.ts
```

You should see `PostgreSQL tables ready` and `CI Triage Server running on http://localhost:4000`.

### 5. Forward webhooks (local development)

```bash
npx smee-client --url https://smee.io/<your-channel> --target http://localhost:4000/webhooks/github
```

### 6. Add the GitHub webhook

In the repository you want monitored, go to **Settings → Webhooks → Add webhook**:

| Field | Value |
| --- | --- |
| Payload URL | your Smee.io channel URL |
| Content type | `application/json` |
| Secret | same value as `GITHUB_WEBHOOK_SECRET` |
| Events | **Workflow runs** |

### 7. Open the dashboard

Open `client/triage-dashboard.html` in your browser. It talks to `http://localhost:4000`. To use a different API address, change the `API` constant in the script.

---

## 🧪 Try It Out

Create a small separate repo with a bug and a failing test:

**`math.js`**
```js
export function add(a, b) {
  return a - b; // bug
}
```

**`math.test.js`**
```js
import test from "node:test";
import assert from "node:assert";
import { add } from "./math.js";

test("add", () => assert.strictEqual(add(2, 3), 5));
```

**`package.json`** (needs `"type": "module"` and a test script)
```json
{ "type": "module", "scripts": { "test": "node --test" } }
```

**`.github/workflows/ci.yml`**
```yaml
name: CI
on: [push]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: npm test
```

Add the webhook to this repo, push, and watch the run move from `RUNNING` to `AWAITING_APPROVAL` in the dashboard. Click **Approve** to get a PR.

---

## 🔌 API Reference

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/webhooks/github` | Receives GitHub `workflow_run` events (signature verified) |
| `GET` | `/api/runs` | Returns the 20 most recent triage runs |
| `POST` | `/api/runs/:id/approve` | Creates the fix branch and PR (only for `AWAITING_APPROVAL` runs) |
| `POST` | `/api/runs/:id/reject` | Marks the run as rejected |

---

## 🔐 Security

* Webhooks are rejected unless `X-Hub-Signature-256` matches the HMAC of the raw request body.
* AI-generated code only runs inside a container with `--network none`, capped memory and CPU, and a 60-second timeout.
* The repository is only modified after an explicit human approval.
* Secrets live in `.env`, which is git-ignored.

---

## ⚠️ Known Limitations

* The sandbox runs `npm test` **without network access and without `npm install`**, so it works best for projects whose tests have no external dependencies (for example, Node's built-in test runner).
* The agent edits **one file** per run and reads at most 6 source files for context.
* The API has no authentication and CORS is open. Run it locally or add your own auth before exposing it.
* The Gemini model is set in `server/src/agent.ts`. Change it there if you want a different model.

---

## 🗺️ Roadmap

- [ ] Install dependencies in a network-enabled build step, then test offline
- [ ] Support multi-file patches
- [ ] Pull the actual failing job logs from GitHub Actions as context
- [ ] Authentication for the dashboard and API
- [ ] Slack or email notifications for runs awaiting approval
- [ ] Docker Compose setup for one-command startup

---

## 🤝 Contributing

Issues and pull requests are welcome. Please open an issue first to discuss larger changes.

## 📄 License

Released under the [MIT License](LICENSE). 

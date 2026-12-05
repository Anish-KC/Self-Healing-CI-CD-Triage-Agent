# Self-Healing CI/CD Triage Agent

An automated CI/CD triage system that listens for failed GitHub Actions workflows, diagnoses bugs using Gemini, verifies fixes inside an isolated Docker sandbox, and waits for human-in-the-loop approval before opening a Pull Request.

## Architecture & Workflow

1. **Trigger:** A GitHub Actions workflow fails and sends a `workflow_run` webhook (forwarded locally via Smee.io).
2. **Context Fetch:** The Express backend pulls the repository files and failing test context from GitHub.
3. **AI Diagnosis:** LangChain + Gemini (`gemini-3.8-flash`) analyzes the failure and generates a patch.
4. **Sandbox Verification:** The patch is tested inside a network-disabled `node:20-alpine` Docker container (up to 3 retry attempts).
5. **Human-in-the-Loop Dashboard:** Verified patches appear in the dashboard (`AWAITING_APPROVAL`) with root-cause analysis, execution traces, code diff, and sandbox test logs.
6. **Approve or Reject:** Approving automatically creates a fix branch (`ai-fix/run-<id>`) and opens a Pull Request on GitHub. Rejecting discards the patch without touching the repository.

## Tech Stack

* **Backend:** Node.js, Express, TypeScript
* **AI Orchestration:** LangChain + Google Gemini (`gemini-3.8-flash`)
* **Sandbox:** Docker (`node:20-alpine`)
* **Database:** PostgreSQL
* **Frontend:** Standalone HTML/CSS/JS Dashboard (`client/triage-dashboard.html`)
* **Webhook Forwarding:** Smee.io

## Project Structure

```text
self-healing-ci/
├── client/
│   └── triage-dashboard.html   # Live human-in-the-loop dashboard
├── server/
│   ├── src/
│   │   ├── index.ts            # Express API & GitHub webhook handler
│   │   ├── agent.ts            # Gemini diagnosis & retry loop
│   │   ├── sandbox.ts          # Isolated Docker test runner
│   │   └── db.ts               # PostgreSQL persistence
│   ├── package.json
│   └── tsconfig.json
├── .gitignore
└── README.md
import express from "express";
import cors from "cors";
import crypto from "crypto";
import dotenv from "dotenv";
import { Octokit } from "@octokit/rest";
import { initDB, pool, addTrace } from "./db.js";
import { runTriagePipeline } from "./agent.js";

dotenv.config();
const app = express();
const octokit = new Octokit({ auth: process.env.GITHUB_TOKEN });

app.use(cors());
app.use(
  express.json({
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

// 1. GitHub Webhook Listener
app.post("/webhooks/github", async (req: any, res) => {
  const signature = req.headers["x-hub-signature-256"] as string;
  const expected =
    "sha256=" +
    crypto
      .createHmac("sha256", process.env.GITHUB_WEBHOOK_SECRET || "")
      .update(req.rawBody)
      .digest("hex");

  if (!signature || signature !== expected) {
    return res.status(401).json({ error: "Invalid webhook signature" });
  }

  const event = req.headers["x-github-event"];
  const payload = req.body;

  if (event === "workflow_run" && payload.action === "completed" && payload.workflow_run.conclusion === "failure") {
    const owner = payload.repository.owner.login;
    const repo = payload.repository.name;
    const branch = payload.workflow_run.head_branch;
    const cloneUrl = payload.repository.clone_url;
    const prNumber = payload.workflow_run.pull_requests?.[0]?.number || null;

    const { rows } = await pool.query(
      `INSERT INTO triage_runs (repo_owner, repo_name, pr_number, head_branch, status)
       VALUES ($1, $2, $3, $4, 'RUNNING') RETURNING id`,
      [owner, repo, prNumber, branch]
    );
    const runId = rows[0].id;

    runTriagePipeline({ runId, owner, repo, branch, cloneUrl });

    return res.status(202).json({ message: "Triage agent triggered", runId });
  }

  res.status(200).json({ message: "Event ignored" });
});

// 2. Dashboard API: Get all triage runs
app.get("/api/runs", async (_req, res) => {
  const { rows } = await pool.query(`SELECT * FROM triage_runs ORDER BY created_at DESC LIMIT 20`);
  res.json(rows);
});

// 3. Human-in-the-Loop: Approve & Open Fix PR
app.post("/api/runs/:id/approve", async (req, res) => {
  const runId = Number(req.params.id);
  const { rows } = await pool.query(`SELECT * FROM triage_runs WHERE id = $1`, [runId]);
  const run = rows[0];

  if (!run || run.status !== "AWAITING_APPROVAL") {
    return res.status(400).json({ error: "Run is not awaiting approval" });
  }

  try {
    const fixBranch = `ai-fix/run-${run.id}`;

    const { data: refData } = await octokit.git.getRef({
      owner: run.repo_owner,
      repo: run.repo_name,
      ref: `heads/${run.head_branch}`,
    });

    await octokit.git.createRef({
      owner: run.repo_owner,
      repo: run.repo_name,
      ref: `refs/heads/${fixBranch}`,
      sha: refData.object.sha,
    });

    const { data: fileData }: any = await octokit.repos.getContent({
      owner: run.repo_owner,
      repo: run.repo_name,
      path: run.target_file,
      ref: fixBranch,
    });

    await octokit.repos.createOrUpdateFileContents({
      owner: run.repo_owner,
      repo: run.repo_name,
      path: run.target_file,
      message: `fix: AI-verified CI patch for ${run.target_file}`,
      content: Buffer.from(run.proposed_content).toString("base64"),
      sha: fileData.sha,
      branch: fixBranch,
    });

    const { data: pr } = await octokit.pulls.create({
      owner: run.repo_owner,
      repo: run.repo_name,
      title: `🤖 Auto-Fix: ${run.target_file}`,
      body: `### Root Cause\n${run.root_cause}\n\n### Sandbox Verification\nVerified in isolated Docker container after **${run.attempts}** attempt(s).`,
      head: fixBranch,
      base: run.head_branch,
    });

    await addTrace(runId, "PR_OPENED", `Human approved. Opened PR: ${pr.html_url}`);
    await pool.query(`UPDATE triage_runs SET status = 'APPROVED', fix_pr_url = $1 WHERE id = $2`, [
      pr.html_url,
      runId,
    ]);

    res.json({ status: "APPROVED", prUrl: pr.html_url });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Human-in-the-Loop: Reject
app.post("/api/runs/:id/reject", async (req, res) => {
  const runId = Number(req.params.id);
  await addTrace(runId, "REJECTED", "Human rejected the proposed fix.");
  await pool.query(`UPDATE triage_runs SET status = 'REJECTED' WHERE id = $1`, [runId]);
  res.json({ status: "REJECTED" });
});

initDB().then(() => {
  app.listen(process.env.PORT || 4000, () => {
    console.log(`🚀 CI Triage Server running on http://localhost:${process.env.PORT || 4000}`);
  });
});
import { Annotation, StateGraph, START, END } from "@langchain/langgraph";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { Octokit } from "@octokit/rest";
import { z } from "zod";
import { pool, addTrace } from "./db.js";
import { runInSandbox } from "./sandbox.js";

const octokit = new Octokit({ auth: process.env.GITHUB_TOKEN });

const llm = new ChatGoogleGenerativeAI({
  model: "gemini-3.5-flash-lite",
  temperature: 0,
  apiKey: process.env.GEMINI_API_KEY,
});

const PatchSchema = z.object({
  rootCause: z.string().describe("Concise explanation of why the CI test failed"),
  targetFile: z.string().describe("Exact relative file path to modify, e.g., math.js"),
  proposedContent: z.string().describe("Complete fixed content of the target file"),
});

const AgentState = Annotation.Root({
  runId: Annotation<number>(),
  owner: Annotation<string>(),
  repo: Annotation<string>(),
  branch: Annotation<string>(),
  cloneUrl: Annotation<string>(),
  failureContext: Annotation<string>(),
  rootCause: Annotation<string>(),
  targetFile: Annotation<string>(),
  proposedContent: Annotation<string>(),
  testPassed: Annotation<boolean>(),
  testOutput: Annotation<string>(),
  attempts: Annotation<number>(),
});

async function fetchContext(state: typeof AgentState.State) {
  await addTrace(state.runId, "FETCH_CONTEXT", `Fetching files for branch ${state.branch}`);

  const { data: tree } = await octokit.git.getTree({
    owner: state.owner,
    repo: state.repo,
    tree_sha: state.branch,
    recursive: "1",
  });

  const codeFiles = tree.tree
    .filter((f) => f.type === "blob" && /\.(js|ts|json)$/.test(f.path || "") && !f.path?.includes("lock"))
    .slice(0, 6);

  let context = "";
  for (const file of codeFiles) {
    if (!file.path) continue;
    const { data } = await octokit.repos.getContent({
      owner: state.owner,
      repo: state.repo,
      path: file.path,
      ref: state.branch,
    });
    if ("content" in data) {
      const decoded = Buffer.from(data.content, "base64").toString("utf-8");
      context += `\n--- FILE: ${file.path} ---\n${decoded}\n`;
    }
  }

  return { failureContext: context, attempts: 0 };
}

async function diagnoseAndPatch(state: typeof AgentState.State) {
  const attemptNum = state.attempts + 1;
  await addTrace(state.runId, "DIAGNOSE", `Attempt ${attemptNum}: Analyzing code & generating patch`);

  const structuredLlm = llm.withStructuredOutput(PatchSchema);

  const prompt = `
You are a senior software engineer fixing a failing CI build.
Here are the repository files:
${state.failureContext}

${state.testOutput ? `Previous sandbox test failure output:\n${state.testOutput}` : ""}

Identify the bug causing the tests to fail and return the complete fixed content for the target file.
Do NOT modify test files unless the test itself has a syntax bug; fix the implementation code.
`;

  const result = await structuredLlm.invoke(prompt);

  return {
    rootCause: result.rootCause,
    targetFile: result.targetFile,
    proposedContent: result.proposedContent,
    attempts: attemptNum,
  };
}

async function verifyInSandbox(state: typeof AgentState.State) {
  await addTrace(state.runId, "SANDBOX_TEST", `Running tests in Docker for ${state.targetFile}`);

  const { passed, output } = await runInSandbox(
    state.cloneUrl,
    state.branch,
    state.targetFile,
    state.proposedContent
  );

  await addTrace(
    state.runId,
    passed ? "SANDBOX_PASS" : "SANDBOX_FAIL",
    passed ? "All tests passed in isolated container!" : output.slice(0, 300)
  );

  return { testPassed: passed, testOutput: output };
}

function routeAfterSandbox(state: typeof AgentState.State) {
  if (state.testPassed) return END;
  if (state.attempts >= 3) return END;
  return "diagnoseAndPatch";
}

const workflow = new StateGraph(AgentState)
  .addNode("fetchContext", fetchContext)
  .addNode("diagnoseAndPatch", diagnoseAndPatch)
  .addNode("verifyInSandbox", verifyInSandbox)
  .addEdge(START, "fetchContext")
  .addEdge("fetchContext", "diagnoseAndPatch")
  .addEdge("diagnoseAndPatch", "verifyInSandbox")
  .addConditionalEdges("verifyInSandbox", routeAfterSandbox);

export const triageAgent = workflow.compile();

export async function runTriagePipeline(params: {
  runId: number;
  owner: string;
  repo: string;
  branch: string;
  cloneUrl: string;
}) {
  try {
    const finalState = await triageAgent.invoke(params);
    const finalStatus = finalState.testPassed ? "AWAITING_APPROVAL" : "FAILED";

    await pool.query(
      `UPDATE triage_runs
       SET status = $1, root_cause = $2, target_file = $3, proposed_content = $4, test_output = $5, attempts = $6
       WHERE id = $7`,
      [
        finalStatus,
        finalState.rootCause,
        finalState.targetFile,
        finalState.proposedContent,
        finalState.testOutput,
        finalState.attempts,
        params.runId,
      ]
    );
  } catch (err: any) {
    await addTrace(params.runId, "ERROR", err.message);
    await pool.query(`UPDATE triage_runs SET status = 'FAILED' WHERE id = $1`, [params.runId]);
  }
}
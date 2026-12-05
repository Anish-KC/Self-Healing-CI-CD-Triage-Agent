import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import path from "path";
import os from "os";

const execFileAsync = promisify(execFile);

export async function runInSandbox(
  cloneUrl: string,
  branch: string,
  targetFile: string,
  proposedContent: string
): Promise<{ passed: boolean; output: string }> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ci-sandbox-"));

  try {
    // 1. Shallow clone the failing branch on the host
    await execFileAsync("git", ["clone", "--depth", "1", "-b", branch, cloneUrl, tmpDir]);

    // 2. Write the AI-proposed fix to the target file
    const fullFilePath = path.join(tmpDir, targetFile);
    await fs.writeFile(fullFilePath, proposedContent, "utf-8");

    // 3. Run tests inside an isolated, network-less Docker container
    const { stdout, stderr } = await execFileAsync(
      "docker",
      [
        "run", "--rm",
        "--network", "none",
        "--memory", "512m",
        "--cpus", "1",
        "-v", `${tmpDir}:/app`,
        "-w", "/app",
        "node:20-alpine",
        "npm", "test"
      ],
      { timeout: 60000 }
    );

    return { passed: true, output: stdout + "\n" + stderr };
  } catch (err: any) {
    const output = `${err.stdout || ""}\n${err.stderr || ""}\n${err.message || ""}`;
    return { passed: false, output: output.slice(-2000) };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
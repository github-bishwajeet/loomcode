import { formatChecks, liveCheck, runChecks } from "./doctor.js";

const checks = await runChecks();
if (process.argv.includes("--live")) checks.push(await liveCheck());
console.log(`\nLoom doctor\n\n${formatChecks(checks)}\n`);
const failed = checks.some((c) => c.status === "fail");
if (!failed && !process.argv.includes("--live"))
  console.log("  Tip: `bun run doctor -- --live` also sends a tiny test prompt.\n");
process.exit(failed ? 1 : 0);

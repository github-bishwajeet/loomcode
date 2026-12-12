import { formatChecks, liveCheck, runChecks } from "./doctor.js";
import { geminiProvider, opencodeProvider } from "./providers/acp.js";
import { claudeProvider } from "./providers/claude.js";
import { codexProvider } from "./providers/codex.js";
import { cursorProvider } from "./providers/cursor.js";
import { ProviderRegistry } from "./providers/registry.js";

const checks = await runChecks();
if (process.argv.includes("--live")) checks.push(await liveCheck());
console.log(`\nLoom doctor\n\n${formatChecks(checks)}\n`);

const providers = await new ProviderRegistry({
  claude: claudeProvider,
  codex: codexProvider,
  gemini: geminiProvider,
  opencode: opencodeProvider,
  cursor: cursorProvider,
}).refresh();
await Promise.all([codexProvider, geminiProvider, opencodeProvider].map((p) => p.shutdown?.()));
console.log("Agents\n");
for (const p of providers) {
  const state = p.ready
    ? "✔ ready"
    : !p.supported
      ? p.installed
        ? "· installed, support coming soon"
        : "· not installed, support coming soon"
      : "✖ not ready";
  const version = p.version ? ` ${p.version}` : "";
  console.log(
    `  ${p.name.padEnd(12)}${version.padEnd(12)} ${state}${p.detail && p.supported ? ` (${p.detail})` : ""}`,
  );
  if (p.fix && (p.supported || p.installed)) console.log(`      → ${p.fix}`);
}
console.log("");
const failed = checks.some((c) => c.status === "fail");
if (!failed && !process.argv.includes("--live"))
  console.log("  Tip: `bun run doctor -- --live` also sends a tiny test prompt.\n");
process.exit(failed ? 1 : 0);

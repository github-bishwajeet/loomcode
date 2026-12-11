// Fails fast with a clear message if Node is too old (better-sqlite3 needs Node 22+).
const major = Number(process.versions.node.split(".")[0]);
if (major < 22) {
  console.error(
    `\n✖ Loom needs Node 22 or newer (24 recommended). You are on Node ${process.versions.node}.\n` +
      "  Fix: run `nvm use` in this folder (or `nvm alias default 24`), then try again.\n",
  );
  process.exit(1);
}

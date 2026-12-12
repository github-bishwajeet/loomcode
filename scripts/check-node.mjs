// Fails fast with a clear message if Node is too old (Loom uses built-in node:sqlite, Node 22.13+).
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(
    `\n✖ Loom needs Node 22.13 or newer (24 recommended). You are on Node ${process.versions.node}.\n` +
      "  Fix: run `nvm use` in this folder (or `nvm alias default 24`), then try again.\n",
  );
  process.exit(1);
}

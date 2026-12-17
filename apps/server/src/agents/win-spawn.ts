/**
 * Windows can't start `.cmd`/`.bat` files directly (Node refuses since 20.12), and npm installs
 * agent CLIs as `.cmd` shims. They have to go through cmd.exe, which re-parses the command line,
 * so every argument is quoted and its cmd.exe metacharacters escaped the way cross-spawn does it.
 * Prompts can be arguments (Cursor), so this escaping is what keeps a prompt from running commands.
 */
const META = /([()\][%!^"`<>&|;, *?])/g;

/** Quotes one argument for a program's own parser, then escapes it for cmd.exe. */
export function escapeCmdArg(arg: string, doubleEscape: boolean): string {
  let s = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1");
  s = `"${s}"`.replace(META, "^$1");
  // npm's .cmd shims pass arguments through cmd.exe a second time.
  if (doubleEscape) s = s.replace(META, "^$1");
  return s;
}

export function escapeCmdCommand(command: string): string {
  return command.replace(META, "^$1");
}

export function needsShell(command: string, platform = process.platform): boolean {
  return platform === "win32" && /\.(cmd|bat)$/i.test(command);
}

/** What to pass to spawn/execFile to run `command args` safely, on any platform. */
export function spawnTarget(
  command: string,
  args: string[],
  platform = process.platform,
): { command: string; args: string[]; windowsVerbatimArguments?: boolean } {
  if (!needsShell(command, platform)) return { command, args };
  const line = [escapeCmdCommand(command), ...args.map((a) => escapeCmdArg(a, true))].join(" ");
  return {
    command: process.env.ComSpec || "cmd.exe",
    args: ["/d", "/s", "/c", `"${line}"`],
    windowsVerbatimArguments: true,
  };
}

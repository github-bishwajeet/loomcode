/**
 * The token saver: instructions that cut what an agent reads and writes, not how carefully it
 * thinks. Output tokens cost several times input, and everything read stays in the context that
 * every later turn re-sends, so trimming both saves the most. Effort and model stay as chosen.
 */

export const TOKEN_SAVER_INSTRUCTIONS = `Token saver is on for this thread. Keep the work as thorough as usual and spend fewer tokens on reading and writing:
- Think, check and test as carefully as you normally would. Never skip reading code you need, running tests or verifying a fix to save tokens.
- Read what the task needs: search first, read the relevant part of a large file instead of all of it, and cap long command output (head, tail, --stat, a test filter). Don't re-read a file you already have unless it changed.
- Leave generated files, lockfiles, build output and vendored code alone unless the task is about them.
- Write short replies: no restating the request, no announcing what you're about to do, no pasting whole files or unchanged code. Mention an edit in a line or show only the changed lines.
- Finish with a brief summary: what changed and anything left to check.`;

/** For agents with no separate instruction slot: a short note in front of the message. */
export function withSaverNote(prompt: string): string {
  return `<rig-token-saver>\n${TOKEN_SAVER_INSTRUCTIONS}\n</rig-token-saver>\n\n${prompt}`;
}

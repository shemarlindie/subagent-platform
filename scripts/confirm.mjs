import { createInterface } from "node:readline/promises";

/** Only an explicit yes confirms the operation. Closing stdin declines. */
export async function confirm(question) {
  const readline = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const closed = new AbortController();
  readline.once("close", () => closed.abort());

  try {
    const answer = await readline.question(`${question} [y/N] `, {
      signal: closed.signal,
    });

    return /^y(es)?$/i.test(answer.trim());
  } catch (error) {
    if (closed.signal.aborted) return false;
    throw error;
  } finally {
    readline.close();
  }
}

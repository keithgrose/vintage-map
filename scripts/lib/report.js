import fs from 'fs';

/** Log a broken data source and flag the run, without stopping the other sources or the deploy. */
export function reportFailure(message) {
  console.log(process.env.GITHUB_ACTIONS ? `::error::${message}` : `ERROR: ${message}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'degraded=true\n');
}

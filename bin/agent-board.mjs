#!/usr/bin/env node
import { runCli } from '../src/cli.mjs';

const code = await runCli(process.argv, {
  cwd: process.cwd(),
  stdout: process.stdout,
  stderr: process.stderr
});
process.exit(code);

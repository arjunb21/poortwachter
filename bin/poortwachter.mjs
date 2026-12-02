#!/usr/bin/env -S node --conditions=source
// Runs the TypeScript sources directly: Node strips the types, so there is no build step.
// "--conditions=source" makes the Waakhond detector resolve to its TypeScript sources too.
import "../src/cli.ts";

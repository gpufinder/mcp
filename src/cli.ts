#!/usr/bin/env node
import { readFileSync } from "node:fs"
import { DEFAULT_URL, runProxy } from "./proxy.js"

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }

const HELP = `gpufinder ${pkg.version} — live cloud GPU prices, stock and price history across 30+ providers.

Usage:
  npx gpufinder setup       Choose one or more AI clients interactively
  npx gpufinder setup --all Set up all detected clients with one confirmation
  npx -y gpufinder mcp      Run the stdio server when launched by an MCP client
  npx gpufinder --version   Print the version

Environment:
  GPUFINDER_API_KEY   Your API key. Free key (60 data calls a month): https://gpufinder.dev/developers
  GPUFINDER_MCP_URL   Override the endpoint (default ${DEFAULT_URL})
  GPUFINDER_DEBUG=1   Log requests to stderr (never the key)

Client config:
  { "mcpServers": { "gpufinder": {
      "command": "npx", "args": ["-y", "gpufinder", "mcp"],
      "env": { "GPUFINDER_API_KEY": "YOUR_API_KEY" } } } }

Docs: https://gpufinder.dev/api
`

async function main() {
  const command = process.argv[2]
  if (command === "--version" || command === "-v") {
    process.stdout.write(`${pkg.version}\n`)
    return
  }
  if (command === "--help" || command === "-h" || command === "help") {
    process.stdout.write(HELP)
    return
  }
  if (command !== undefined && command !== "mcp" && command !== "setup") {
    process.stderr.write(`Unknown command: ${command}\n\n${HELP}`)
    process.exitCode = 1
    return
  }

  const args = process.argv.slice(3)
  if (args.includes("--help") || args.includes("-h")) {
    if (command === "setup") {
      process.stdout.write("Usage: gpufinder setup [--all]\n\nChoose clients interactively. Use --all to review and confirm all detected clients together.\n")
    } else {
      process.stdout.write("Usage: gpufinder mcp\n\nYour MCP client launches this command and sends requests over stdin. Set GPUFINDER_API_KEY for tool calls. In a terminal, run gpufinder setup to connect a client.\n")
    }
    return
  }
  const selectAll = command === "setup" && process.argv[3] === "--all"
  if (command === "setup" && process.argv.length > (selectAll ? 4 : 3)) {
    throw new Error("Usage: gpufinder setup [--all]")
  }
  if (process.stdin.isTTY) {
    const { runSetup } = await import("./setup.js")
    await runSetup(selectAll)
    return
  }
  if (command === "setup") {
    process.stderr.write("Interactive setup needs a terminal. Run npx gpufinder setup in your terminal or visit https://gpufinder.dev/api#mcp\n")
    process.exitCode = 1
    return
  }
  const apiKey = process.env.GPUFINDER_API_KEY?.trim() || undefined
  const debug = process.env.GPUFINDER_DEBUG === "1"
  if (!apiKey) {
    process.stderr.write(
      "gpufinder: GPUFINDER_API_KEY is not set. Tools will list, but calls need a free key: https://gpufinder.dev/developers\n",
    )
  }
  await runProxy({
    input: process.stdin,
    output: process.stdout,
    url: process.env.GPUFINDER_MCP_URL?.trim() || DEFAULT_URL,
    apiKey,
    userAgent: `gpufinder-npm/${pkg.version} (+https://gpufinder.dev/api)`,
    log: debug ? (line) => process.stderr.write(`gpufinder: ${line}\n`) : undefined,
  })
}

main().catch((error: unknown) => {
  process.stderr.write(`gpufinder: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})

import { spawnSync } from "node:child_process"
import { accessSync, constants } from "node:fs"
import { delimiter, join } from "node:path"
import { createInterface } from "node:readline"
import { isDesktopEditorInstalled } from "./editors.js"
import { DEFAULT_URL } from "./proxy.js"

const GUIDE = "https://gpufinder.dev/api#mcp"
const CLIENTS = [
  { name: "Claude Code", bin: "claude" },
  { name: "Cursor", bin: "cursor" },
  { name: "VS Code", bin: "code" },
  { name: "Codex CLI", bin: "codex" },
  { name: "Other client", bin: "" },
] as const
type Client = (typeof CLIENTS)[number]

function hasCommand(command: string) {
  const suffixes = process.platform === "win32" ? [".exe", ".cmd", ".bat"] : [""]
  return (process.env.PATH ?? "").split(delimiter).filter(Boolean).some(dir =>
    suffixes.some(suffix => {
      try {
        accessSync(join(dir, command + suffix), constants.X_OK)
        return true
      } catch {
        return false
      }
    }),
  )
}

function write(message: string) {
  process.stderr.write(message)
}

function resolveSelection(choice: string, detected: Client[]): Client[] {
  if (choice === "" || choice === "all") return detected
  const selected = new Set<Client>()
  for (const value of choice.split(",").map(token => token.trim())) {
    const client = CLIENTS.find((item, i) => value === String(i + 1) || value === item.name.toLowerCase())
    if (!client) return []
    selected.add(client)
  }
  return [...selected]
}

function describeAction(client: Client) {
  if (client.bin === "claude" || client.bin === "codex") return `Add GPU Finder to your ${client.name} user configuration`
  if (client.bin) return `Open the GPU Finder install dialog in ${client.name}`
  return "Open the setup guide in your browser"
}

async function chooseClients(selectAll: boolean): Promise<Client[] | undefined> {
  const detected = CLIENTS.filter(client => client.bin && (hasCommand(client.bin) || isDesktopEditorInstalled(client.bin)))
  if (selectAll && !detected.length) {
    throw new Error("No supported clients detected. Run npx gpufinder setup to select an editor manually.")
  }
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  const lines = rl[Symbol.asyncIterator]()
  rl.on("SIGINT", () => rl.close())
  const ask = async (prompt: string) => {
    rl.setPrompt(prompt)
    rl.prompt()
    const answer = await lines.next()
    return answer.done ? undefined : answer.value.trim().toLowerCase()
  }

  try {
    const color = process.stderr.isTTY && process.env.NO_COLOR === undefined && process.env.TERM !== "dumb"
    const title = color ? "\x1b[1;36m◆  GPU Finder setup\x1b[0m" : "◆  GPU Finder setup"
    write(`\n${title}\n\n   Where would you like to use GPU Finder?\n\n`)
    for (const [index, client] of CLIENTS.entries()) {
      write(`   ${index + 1}  ${client.name}${detected.includes(client) ? "  ·  detected" : ""}\n`)
    }
    write("\n")
    let choice: string | undefined = selectAll ? "all" : undefined
    for (;;) {
      if (choice === undefined) {
        const prompt = detected.length ? "Enter for all detected, or choose by number (e.g. 1,3)" : "Choose by number (e.g. 2,3)"
        choice = await ask(`   ${prompt}, or q to quit › `)
        if (choice === undefined || choice === "q") return
      }
      const selected = resolveSelection(choice, detected)
      choice = undefined
      if (!selected.length) {
        write("   Enter one or more client numbers separated by commas.\n")
        continue
      }
      const missing = selected.find(client => (client.bin === "claude" || client.bin === "codex") && !detected.includes(client))
      if (missing) {
        write(`   Couldn’t find ${missing.bin} on PATH. Choose another client or 5 for manual setup.\n`)
        continue
      }
      write("\n" + selected.map(client => `   • ${describeAction(client)}\n`).join(""))
      for (;;) {
        const confirm = await ask("   Continue? [Y/n] › ")
        if (confirm === undefined || confirm === "q") return
        if (confirm === "" || confirm === "yes" || confirm === "y") return selected
        if (confirm === "n" || confirm === "no") break
        write("   Press Enter to continue, or type n to change your selection.\n")
      }
    }
  } finally {
    rl.close()
  }
}

function openLink(url: string) {
  if (process.platform === "win32") return spawnSync("rundll32.exe", ["url.dll,FileProtocolHandler", url])
  return spawnSync(process.platform === "darwin" ? "open" : "xdg-open", [url])
}

// Windows npm installs may expose the CLI as a .cmd shim. Only fixed CLI names
// and arguments from this module are passed to cmd.exe.
function runCli(bin: "claude" | "codex", args: string[], captureOutput = false) {
  return spawnSync(bin, args, {
    shell: process.platform === "win32",
    stdio: captureOutput ? "pipe" : "inherit",
    encoding: "utf8",
  })
}

function install(client: Client) {
  const bin = client.bin
  if (bin === "claude" || bin === "codex") {
    const url = bin === "codex" ? DEFAULT_URL + "/openai" : DEFAULT_URL
    if (bin === "codex") {
      // Codex add replaces entries with the same name, including their auth settings.
      const existing = runCli(bin, ["mcp", "get", "gpufinder", "--json"], true)
      if (existing.status === 0) return "Codex already has a gpufinder entry. Run codex mcp get gpufinder to review it."
      if (!/no mcp server named/i.test(existing.stderr ?? "")) {
        throw new Error("Couldn’t check your Codex configuration. Run codex mcp get gpufinder for details.")
      }
    }
    const args = bin === "claude"
      ? ["mcp", "add", "--transport", "http", "--scope", "user", "gpufinder", url]
      : ["mcp", "add", "gpufinder", "--url", url]
    const result = runCli(bin, args, bin === "claude")
    if (result.signal === "SIGINT" || result.status === 130) {
      process.exitCode = 130
      return "Setup interrupted."
    }
    if (bin === "claude" && result.status !== 0) {
      const diagnostic = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim()
      if (/MCP server gpufinder already exists in user config/i.test(diagnostic)) {
        return "Claude Code already has a gpufinder entry. Use /mcp to review it."
      }
      if (diagnostic) write(diagnostic + "\n")
    }
    if (result.status !== 0) throw new Error(`${client.name} could not finish setup. See the client output above or ${GUIDE}`)
    return bin === "claude"
      ? "Added to Claude Code. Open Claude Code and use /mcp to sign in to GPU Finder."
      : "Added to Codex. If sign-in is pending, run codex mcp login gpufinder."
  }

  let link = GUIDE
  if (bin === "cursor") {
    const config = Buffer.from(JSON.stringify({ url: DEFAULT_URL })).toString("base64")
    link = `cursor://anysphere.cursor-deeplink/mcp/install?name=gpufinder&config=${encodeURIComponent(config)}`
  } else if (bin === "code") {
    const config = JSON.stringify({ name: "gpufinder", type: "http", url: DEFAULT_URL })
    link = `vscode:mcp/install?${encodeURIComponent(config)}`
  }
  if (openLink(link).status !== 0) throw new Error(`Couldn’t open ${client.bin ? client.name : "your browser"}. Continue at ${GUIDE}`)
  return bin ? `Continue in ${client.name}. Confirm the installation and sign in to GPU Finder when prompted.`
    : `Choose your client in the setup guide at ${GUIDE}.`
}

export async function runSetup(selectAll: boolean) {
  const clients = await chooseClients(selectAll)
  if (!clients) {
    write("\n   Setup cancelled.\n")
    return
  }
  for (const client of clients) {
    try {
      write(`\n   ${install(client)}\n`)
      if (process.exitCode === 130) return
    } catch (error) {
      process.exitCode = 1
      write(`\n   ${error instanceof Error ? error.message : String(error)}\n`)
    }
  }
  if (!process.exitCode) write("\n   Once connected, ask “Where can I rent an H100 right now?”\n\n")
}

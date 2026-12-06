import { spawnSync } from "node:child_process"
import { accessSync, constants } from "node:fs"
import { delimiter, join } from "node:path"
import { createInterface } from "node:readline"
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

async function chooseClient(): Promise<Client | undefined> {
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
    const suggested = CLIENTS.find(client => client.bin && hasCommand(client.bin))
    for (const [index, client] of CLIENTS.entries()) {
      const detected = client.bin && hasCommand(client.bin) ? "  ·  detected" : ""
      write(`   ${index + 1}  ${client.name}${detected}\n`)
    }
    write("\n")
    for (;;) {
      const prompt = suggested ? `Enter for ${suggested.name}, 1–5 to choose, or q to quit` : "Choose 1–5, or q to quit"
      const choice = await ask(`   ${prompt} › `)
      if (choice === undefined || choice === "q") return
      const client = choice === "" ? suggested : CLIENTS.find((item, i) => choice === String(i + 1) || choice === item.name.toLowerCase())
      if (!client) {
        write("   Enter the number beside your client.\n")
        continue
      }
      if ((client.bin === "claude" || client.bin === "codex") && !hasCommand(client.bin)) {
        write(`   Couldn’t find ${client.bin} on PATH. Choose another client or 5 for manual setup.\n`)
        continue
      }
      const action = client.bin === "claude" || client.bin === "codex"
        ? `Add GPU Finder to your ${client.name} user configuration`
        : client.bin ? `Open the GPU Finder install dialog in ${client.name}` : "Open the setup guide in your browser"
      for (;;) {
        const confirm = await ask(`   ${action}? [Y/n] › `)
        if (confirm === undefined || confirm === "q") return
        if (confirm === "" || confirm === "yes" || confirm === "y") return client
        if (confirm === "n" || confirm === "no") break
        write("   Press Enter to continue, or type n to choose another client.\n")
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
function runCli(bin: "claude" | "codex", args: string[], inspect = false) {
  return spawnSync(bin, args, {
    shell: process.platform === "win32",
    stdio: inspect ? "pipe" : [bin === "claude" ? "ignore" : "inherit", "inherit", "inherit"],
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
    const result = runCli(bin, args)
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

export async function runSetup() {
  const client = await chooseClient()
  if (!client) {
    write("\n   Setup cancelled.\n")
    return
  }
  const result = install(client)
  write(`\n   ${result}\n\n   Once connected, ask “Where can I rent an H100 right now?”\n\n`)
}

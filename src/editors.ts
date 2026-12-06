import { statSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export function isDesktopEditorInstalled(bin: string, platform = process.platform, env = process.env) {
  if (bin !== "cursor" && bin !== "code") return false
  let paths: string[]
  if (platform === "darwin") {
    const app = bin === "code" ? "Visual Studio Code.app" : "Cursor.app"
    paths = ["/Applications", join(homedir(), "Applications")].map(root =>
      join(root, app, "Contents", "Info.plist"))
  } else if (platform === "win32") {
    const roots = [env.ProgramFiles, env["ProgramFiles(x86)"]]
    if (env.LOCALAPPDATA) roots.push(join(env.LOCALAPPDATA, "Programs"))
    const folder = bin === "code" ? "Microsoft VS Code" : "cursor"
    const exe = bin === "code" ? "Code.exe" : "Cursor.exe"
    paths = roots.filter((root): root is string => Boolean(root)).map(root => join(root, folder, exe))
  } else if (platform === "linux") {
    const desktopFile = bin + ".desktop"
    const dataDirs = (env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":")
    const userData = env.XDG_DATA_HOME || join(homedir(), ".local", "share")
    paths = [userData, ...dataDirs].filter(Boolean).map(dir => join(dir, "applications", desktopFile))
    paths.push(join("/usr/share", bin, bin), join("/opt", bin === "code" ? "visual-studio-code" : "Cursor", bin))
  } else {
    return false
  }
  return paths.some(path => {
    try {
      return statSync(path).isFile()
    } catch {
      return false
    }
  })
}

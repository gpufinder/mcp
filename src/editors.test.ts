import { statSync, type Stats } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { isDesktopEditorInstalled } from "./editors.js"

vi.mock("node:fs", () => ({ statSync: vi.fn() }))

describe("desktop detection without a CLI launcher", () => {
  const env = { LOCALAPPDATA: "local", ProgramFiles: "system", XDG_DATA_HOME: "/user/data" }
  it.each([
    ["darwin", "cursor", join(homedir(), "Applications", "Cursor.app", "Contents", "Info.plist")],
    ["darwin", "code", join("/Applications", "Visual Studio Code.app", "Contents", "Info.plist")],
    ["win32", "cursor", join("local", "Programs", "cursor", "Cursor.exe")],
    ["win32", "code", join("system", "Microsoft VS Code", "Code.exe")],
    ["linux", "cursor", join("/user/data", "applications", "cursor.desktop")],
    ["linux", "code", join("/usr/share", "code", "code")],
  ] as const)("finds %s %s at %s", (platform, bin, installed) => {
    vi.mocked(statSync).mockImplementation(path => {
      if (path !== installed) throw new Error("missing")
      return { isFile: () => true } as Stats
    })
    expect(isDesktopEditorInstalled(bin, platform, env)).toBe(true)
  })
  it("ignores missing editors and candidates that are directories", () => {
    vi.mocked(statSync).mockReturnValue({ isFile: () => false } as Stats)
    expect(isDesktopEditorInstalled("cursor", "linux", env)).toBe(false)
    expect(isDesktopEditorInstalled("claude", "darwin", env)).toBe(false)
  })
})

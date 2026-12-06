"""Exercise the built CLI with a real terminal and isolated client launchers."""
import json
import os
from pathlib import Path
import pty
import shutil
import subprocess
import tempfile
from urllib.parse import parse_qs, unquote, urlparse
from base64 import b64decode

CLI = Path(__file__).resolve().parents[1] / "dist/cli.js"
NODE = shutil.which("node")


def run(env, args, answers):
    master, slave = pty.openpty()
    try:
        with subprocess.Popen([NODE, CLI, *args], stdin=slave, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, env=env) as proc:
            os.write(master, answers.encode())
            try:
                out, err = proc.communicate(timeout=6)
            except subprocess.TimeoutExpired:
                proc.kill()
                raise
        assert proc.returncode == 0 and not out, (proc.returncode, out, err)
        return err.decode()
    finally:
        os.close(master)
        os.close(slave)


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    log = root / "args"
    env = dict(os.environ, PATH=tmp, SETUP_LOG=str(log))
    for name in ("claude", "codex", "open", "xdg-open"):
        shim = root / name
        shim.write_text("""#!/bin/sh
if [ "$2" = get ]; then
    if [ "$EXISTING" = yes ]; then exit 0; fi
    echo "No MCP server named 'gpufinder' found." >&2
    exit 1
fi
printf '%s\\n' "$@" > "$SETUP_LOG"
""")
        shim.chmod(0o755)

    for args in ([], ["mcp"], ["setup"]):
        assert "cancelled" in run(env, args, "q\n")
        assert not log.exists()

    assert "Added to Claude Code" in run(env, [], "bad\n1\nn\n1\ny\n")
    assert log.read_text().splitlines() == ["mcp", "add", "--transport", "http", "--scope", "user",
                                          "gpufinder", "https://gpufinder.dev/mcp"]
    assert "Continue in Cursor" in run(env, ["setup"], "2\n\n")
    cursor = parse_qs(urlparse(log.read_text().strip()).query)
    assert cursor["name"] == ["gpufinder"]
    assert json.loads(b64decode(cursor["config"][0])) == {"url": "https://gpufinder.dev/mcp"}
    assert "Continue in VS Code" in run(env, ["setup"], "3\ny\n")
    assert json.loads(unquote(urlparse(log.read_text().strip()).query)) == {
        "name": "gpufinder", "type": "http", "url": "https://gpufinder.dev/mcp"}
    assert "Added to Codex" in run(env, ["setup"], "4\ny\n")
    assert log.read_text().splitlines() == ["mcp", "add", "gpufinder", "--url", "https://gpufinder.dev/mcp/openai"]
    log.unlink()
    assert "already has" in run(dict(env, EXISTING="yes"), ["setup"], "4\ny\n")
    assert not log.exists()

    missing_tty = subprocess.run([NODE, CLI, "setup"], input=b"", capture_output=True, env=env, timeout=5)
    assert missing_tty.returncode == 1 and not missing_tty.stdout and b"needs a terminal" in missing_tty.stderr
    for args in ([], ["mcp"]):
        ping = subprocess.run([NODE, CLI, *args], input=b'{"jsonrpc":"2.0","id":1,"method":"ping"}\n',
                              capture_output=True, env=env, timeout=5, check=True)
        assert json.loads(ping.stdout) == {"jsonrpc": "2.0", "id": 1, "result": {}}
print("Interactive setup, cancellation, client registration and piped MCP checks passed.")

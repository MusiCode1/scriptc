"""Starts the built server on loopback with an empty home and reads its environment endpoint."""
import json, os, socket, subprocess, sys, tempfile, time, urllib.request

home = tempfile.mkdtemp(prefix="t3-check-")
env = dict(HOME=home, T3CODE_HOME=home + "/state", TMPDIR=home, LANG="C.UTF-8",
           PATH="/usr/local/bin:/usr/bin:/bin", SHELL="/bin/bash")
with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    port = str(s.getsockname()[1])
log = open(sys.argv[2], "w")
p = subprocess.Popen([sys.argv[1], "--host", "127.0.0.1", "--port", port], env=env, cwd=home,
                     stdout=log, stderr=subprocess.STDOUT)
try:
    for _ in range(240):
        if p.poll() is not None:
            sys.exit(f"server exited with {p.returncode}")
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/.well-known/t3/environment", timeout=4) as r:
                a = json.load(r)
            print("server answered:", a["serverVersion"], a["databaseMigration"], a["orchestrationProtocolVersion"])
            break
        except OSError:
            time.sleep(0.25)
    else:
        sys.exit("server did not answer")
finally:
    if p.poll() is None:
        p.terminate()
    p.wait(15)

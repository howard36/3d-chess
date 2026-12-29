"""The server benchmark's exit code, all that bench/run.mjs judges the tier by."""

import json
import os
import subprocess
import sys

BENCH_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "bench")

# One section that raises, and one whose server cannot start
BROKEN_RUN = """
import sys
import bench_server as b

def raises(ctx):
    raise RuntimeError("no such call")

b.SERVER_MODELS["dict"] = "no-such-model"
b.SPECS = (b.Spec("store", "store", (), raises), b.Spec("move-rtt", "move_rtt", ("dict",), raises))
sys.argv = ["bench_server.py", "--quick", "--out", sys.argv[1]]
b.main()
"""


def test_failed_sections_fail_the_run_and_say_why(tmp_path):
    out = tmp_path / "server.json"
    run = subprocess.run(
        [sys.executable, "-c", BROKEN_RUN, str(out)],
        cwd=BENCH_DIR,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert run.returncode == 1, run.stderr
    raised, no_server = (s["intro"] for s in json.loads(out.read_text())["sections"])
    assert "no such call" in raised
    # The reason itself: the server's log is deleted with the run
    assert "unknown store model 'no-such-model'" in no_server
    assert raised in run.stderr and no_server in run.stderr

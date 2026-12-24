"""The first step of .github/workflows/release.yml compares the version number in several files.

The same step runs here, so a file that was moved or forgotten is noticed before somebody starts a release.
"""
import re
import textwrap
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_release_workflow_finds_the_version_everywhere(tmp_path, monkeypatch):
    yml = (ROOT / ".github" / "workflows" / "release.yml").read_text("utf-8")
    step = re.search(r"- name: Read the version\n.*?run: \|\n(.*?)\n\n", yml, re.S)
    assert step, "the step 'Read the version' is missing in release.yml"
    out = tmp_path / "out"
    monkeypatch.chdir(ROOT)
    monkeypatch.setenv("GITHUB_OUTPUT", str(out))
    exec(compile(textwrap.dedent(step.group(1)), "release.yml", "exec"), {})
    assert re.fullmatch(r"version=\d+\.\d+\.\d+\n", out.read_text())

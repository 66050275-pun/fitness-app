"""The service stands alone, and the app does not know it yet."""
import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def imported(folder: str) -> set[str]:
    names = set()
    for file in (ROOT / folder).rglob("*.py"):
        for node in ast.walk(ast.parse(file.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Import):
                names |= {alias.name.split(".")[0] for alias in node.names}
            elif isinstance(node, ast.ImportFrom) and node.level == 0:
                names.add(node.module.split(".")[0])
    return names


def test_no_code_is_shared_with_the_ai_backend():
    assert "backend" not in imported("billing_api") and "billing_api" not in imported("backend")


def test_streamlit_does_not_install_the_services_packages():
    installed = (ROOT / "requirements.txt").read_text(encoding="utf-8").lower()
    assert not any(name in installed for name in ("fastapi", "uvicorn", "pyjwt"))


def test_versions_are_exact():
    lines = (ROOT / "billing_api/requirements.txt").read_text(encoding="utf-8").splitlines()
    assert all("==" in line for line in lines if line and not line.startswith("#"))

from __future__ import annotations

from typer.testing import CliRunner

from radar.cli import app

runner = CliRunner()


def test_help_lists_commands() -> None:
    result = runner.invoke(app, ["--help"])
    assert result.exit_code == 0
    assert "version" in result.output


def test_version_shows_package_and_strategy() -> None:
    result = runner.invoke(app, ["version"])
    assert result.exit_code == 0
    assert "radar 0.1.0" in result.output
    assert "A-1.0" in result.output

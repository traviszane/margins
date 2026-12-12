import asyncio
import json

from margins import mcp_server


def test_get_status_reports_essay_files(project):
    (project / "essays" / "my-essay").mkdir()
    (project / "essays" / "my-essay" / "process.json").write_text('{"text": "a"}\n')
    (project / "essays" / ".gitkeep").write_text("")

    status = mcp_server.get_status()
    assert status["file_count"] == 1  # dotfiles are skipped
    assert status["files"][0]["path"] == "my-essay/process.json"
    assert status["total_bytes"] == len('{"text": "a"}\n')


def test_get_status_via_mcp_protocol(project):
    async def call():
        tools = await mcp_server.mcp.list_tools()
        result = await mcp_server.mcp.call_tool("get_status", {})
        return tools, result

    tools, result = asyncio.run(call())
    tool = next(t for t in tools if t.name == "get_status")
    assert tool.annotations.read_only_hint is True
    assert not result.is_error
    assert json.loads(result.content[0].text)["file_count"] == 0

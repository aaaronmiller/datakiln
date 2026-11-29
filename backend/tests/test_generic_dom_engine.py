"""
Generic DOM task engine: step grammar, templates, sessions, molecules and the
three acceptance workflows (listing post, Gemini Deep Research, YouTube link
through a Gemini Gem). Everything runs against the in-memory fake browser in
``fake_browser.py``; no test opens a real site.
"""

import asyncio
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import dag_executor  # noqa: E402
from app.models.workflow import Workflow  # noqa: E402
from app.models.workflow_schema import ExecutableNode  # noqa: E402
from app.services import dom_engine, molecule_library  # noqa: E402
from dag_executor import WorkflowExecutor, WorkflowPlanner, convert_and_execute, execute_dom_sequence, legacy_workflow_to_composition  # noqa: E402
from fake_browser import FakeBrowserPage, FakeElement  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "workflows"


def run(coro):
    return asyncio.run(coro)


@pytest.fixture(autouse=True)
def offline_url_guard(monkeypatch):
    """Keep the URL guard's scheme/host checks but skip DNS (tests are offline)."""
    def guard(url: str) -> str:
        if not url.startswith(("http://", "https://")):
            raise ValueError("only http and https URLs are allowed")
        return url

    monkeypatch.setattr(dag_executor, "validate_public_url", guard)


@pytest.fixture
def upload_root(tmp_path, monkeypatch):
    root = tmp_path / "uploads"
    root.mkdir()
    for name in ("desk-1.jpg", "desk-2.jpg"):
        (root / name).write_bytes(b"jpg")
    monkeypatch.setenv("DATAKILN_UPLOAD_ROOT", str(root))
    return root


# ─── fake sites ──────────────────────────────────────────────────────────────


def listing_site():
    return {
        "https://listings.example/post": lambda: {
            "title": "Post a listing",
            "elements": {
                "select[name=category]": FakeElement(options=["furniture", "electronics"]),
                "#title": FakeElement(),
                "#price": FakeElement(),
                "#body": FakeElement(),
                "input[type=file]": FakeElement(is_file_input=True, visible=False),
                "button.continue": FakeElement("Continue", navigates_to="https://listings.example/post/review"),
            },
        },
        "https://listings.example/post/review": lambda: {
            "title": "Review",
            "elements": {
                "h1": FakeElement("Review your listing"),
                "button.publish": FakeElement("Publish", navigates_to="https://listings.example/confirm/123"),
            },
        },
        "https://listings.example/confirm/*": lambda: {
            "title": "Posted",
            "elements": {
                "h1": FakeElement("Your listing is live"),
                "a.listing-link": FakeElement("View listing", attrs={"href": "https://listings.example/item/123"}),
            },
        },
    }


GEMINI_INPUT = "rich-textarea [contenteditable='true']"
GEMINI_SEND = "button[aria-label*='Send']"
GEMINI_ANSWER = "div[data-message-author-role='model']"


def chat_site():
    def page():
        elements = {
            GEMINI_INPUT: FakeElement(),
            "div.label:has-text('Deep Research')": FakeElement("Deep Research"),
        }

        def send(p):
            question = p.elements[GEMINI_INPUT].value
            p.elements[GEMINI_ANSWER] = FakeElement(f"Answer for: {question}")
            p.elements["span.mdc-button__label:has-text('Start research')"] = FakeElement("Start research")

        elements[GEMINI_SEND] = FakeElement("Send", on_click=send)
        return {"title": "Gemini", "elements": elements}

    return {"https://gemini.google.com/*": page}


def execute(workflow_dict, page, **options):
    wf = Workflow(**workflow_dict)
    ctx = {"page": page, "dom_action_delay_ms": 0}
    if options:
        ctx["execution_options"] = options
    return run(convert_and_execute(wf, ctx))


def load_fixture(name):
    return json.loads((FIXTURES / f"{name}.json").read_text())


# ─── templates and step grammar ──────────────────────────────────────────────


def test_templates_resolve_dotted_paths_json_strings_and_keep_list_types():
    scope = {"inputs": {"input": json.dumps({"title": "Desk", "photos": ["a.jpg", "b.jpg"]})}, "params": {"n": 2}}
    assert dom_engine.render_template("{{inputs.input.title}} x{{params.n}}", scope) == "Desk x2"
    assert dom_engine.render_template("{{inputs.input.photos}}", scope) == ["a.jpg", "b.jpg"]
    assert dom_engine.render_template("{{inputs.input.photos.1}}", scope) == "b.jpg"


def test_unresolved_template_is_an_error_not_an_empty_fill():
    with pytest.raises(dom_engine.TemplateError, match="inputs.missing"):
        dom_engine.render_template("{{inputs.missing}}", {"inputs": {}})
    with pytest.raises(dom_engine.TemplateError, match="unknown template scope"):
        dom_engine.render_template("{{title}}", {"inputs": {}})


def test_params_render_at_plan_time_and_leave_runtime_scopes():
    out = dom_engine.render_params({"target": "{{params.url}}", "value": "{{inputs.query}}", "t": "{{params.ms}}"},
                                   {"url": "https://x.example", "ms": 500})
    assert out == {"target": "https://x.example", "value": "{{inputs.query}}", "t": 500}


def test_legacy_editor_actions_map_to_the_canonical_grammar():
    legacy = [
        {"selector": "#title", "actionType": "type", "value": "Desk", "delay": 100},
        {"selector": "button.go", "actionType": "click"},
        {"action": "waitForVisible", "selector": ".done"},
        {"action": "fill", "selector": "#q", "value_source": "input.query"},
    ]
    steps = [dom_engine.normalize_step(s) for s in legacy]
    assert steps[0] == {"action": "fill", "target": "#title", "value": "Desk", "delay_before_ms": 100}
    assert steps[1] == {"action": "click", "target": "button.go"}
    assert steps[2]["action"] == "wait" and steps[2]["until"] == "visible"
    assert steps[3]["value"] == "{{inputs.query}}"


def test_validate_steps_reports_problems_before_any_browser_opens():
    problems = dom_engine.validate_steps([
        {"action": "teleport"},
        {"action": "click"},
        {"action": "upload", "target": "input[type=file]"},
        {"action": "fill", "target": "#a", "value": "{{title}}"},
    ])
    assert any("unsupported action 'teleport'" in p for p in problems)
    assert any("'click' needs a target" in p for p in problems)
    assert any("'upload' needs files" in p for p in problems)
    assert any("unknown template scope" in p for p in problems)


def test_every_verb_runs_against_a_page(upload_root, tmp_path):
    def site():
        return {"title": "Form", "elements": {
            "#name": FakeElement(), "#notes": FakeElement(), "#kind": FakeElement(options=["a", "b"]),
            "#agree": FakeElement(), "#menu": FakeElement(), "#file": FakeElement(is_file_input=True),
            "#out": FakeElement("Saved!", html="<b>Saved!</b>"), "#link": FakeElement(attrs={"href": "/done"}),
        }}

    page = FakeBrowserPage({"https://form.example/*": site})
    steps = [
        {"action": "goto", "target": "https://form.example/new"},
        {"action": "fill", "target": "#name", "value": "Ada"},
        {"action": "type", "target": "#notes", "value": "hi"},
        {"action": "press", "target": "#notes", "key": "Tab"},
        {"action": "select", "target": "#kind", "value": "b"},
        {"action": "check", "target": "#agree"},
        {"action": "uncheck", "target": "#agree"},
        {"action": "hover", "target": "#menu"},
        {"action": "upload", "target": "#file", "files": ["desk-1.jpg"]},
        {"action": "wait", "target": "#out", "until": "visible"},
        {"action": "wait", "until": "url", "match": "*/new"},
        {"action": "assert", "target": "#out", "value": "Saved"},
        {"action": "capture", "target": "#out", "save_as": "text"},
        {"action": "capture", "target": "#out", "mode": "html", "save_as": "html"},
        {"action": "capture", "target": "#name", "mode": "value", "save_as": "name"},
        {"action": "capture", "target": "#link", "mode": "attr", "attr": "href", "save_as": "href"},
        {"action": "scroll", "target": "#out"},
        {"action": "screenshot", "value": "proof"},
    ]
    runner = dom_engine.StepRunner(page, dom_engine.SelectorResolver(), {"inputs": {}}, url_guard=lambda u: u,
                                   defaults={"delay_before_ms": 0}, screenshot_dir=tmp_path)
    out = run(runner.run(steps))
    assert out["outputs"] == {"text": "Saved!", "html": "<b>Saved!</b>", "name": "Ada", "href": "/done"}
    assert page.elements["#kind"].selected == ["b"]
    assert page.elements["#agree"].checked is False
    assert page.elements["#file"].files and page.elements["#file"].files[0].endswith("desk-1.jpg")
    assert (tmp_path / "proof.png").exists()
    assert [entry["status"] for entry in out["step_log"]] == ["ok"] * len(steps)


def test_upload_outside_the_upload_folder_is_refused(upload_root, tmp_path):
    outside = tmp_path / "secret.txt"
    outside.write_text("x")
    page = FakeBrowserPage({"https://f.example/": lambda: {"elements": {"#f": FakeElement(is_file_input=True)}}})
    runner = dom_engine.StepRunner(page, dom_engine.SelectorResolver(), {"inputs": {}}, url_guard=lambda u: u,
                                   defaults={"delay_before_ms": 0})
    with pytest.raises(dom_engine.StepError, match="outside the upload folder"):
        run(runner.run([{"action": "goto", "target": "https://f.example/"},
                        {"action": "upload", "target": "#f", "files": [str(outside)]}]))


def test_fallback_targets_and_registry_keys():
    page = FakeBrowserPage({"https://f.example/": lambda: {"elements": {"#real": FakeElement()}}})
    registry = dom_engine.SelectorResolver(lambda key: {"selector": "#missing", "fallback_selectors": ["#real"]}
                                           if key == "form.name" else None)
    runner = dom_engine.StepRunner(page, registry, {"inputs": {}}, url_guard=lambda u: u,
                                   defaults={"delay_before_ms": 0, "timeout_ms": 1000})
    run(runner.run([{"action": "goto", "target": "https://f.example/"},
                    {"action": "fill", "target": "@form.name", "value": "a"},
                    {"action": "fill", "target": "#nope", "fallback_targets": ["#real"], "value": "b"}]))
    assert page.elements["#real"].value == "b"
    with pytest.raises(dom_engine.StepError, match="not in the selector registry"):
        run(runner.run([{"action": "click", "target": "@unknown.key"}]))


def test_failed_assert_fails_the_node_and_optional_steps_are_skipped():
    page = FakeBrowserPage({"https://f.example/": lambda: {"elements": {"h1": FakeElement("Error: try again")}}})
    node = ExecutableNode(id="n", type="dom.sequence", config={"dom_action_sequence": [
        {"action": "goto", "target": "https://f.example/"},
        {"action": "click", "target": "#cookie-banner", "optional": True},
        {"action": "assert", "target": "h1", "value": "Posted"},
    ]})
    out = run(execute_dom_sequence(node, {}, {"page": page, "dom_action_delay_ms": 0}))
    assert "step 3 (assert)" in out["error"]
    assert out["failed_step"] == 2
    assert out["step_log"][1]["status"] == "skipped"


def test_blocker_detection_ignores_ordinary_body_words():
    page = FakeBrowserPage({"https://f.example/": lambda: {"title": "Help", "elements": {
        "p": FakeElement("Why do some sites show a captcha or access denied page?")}}})
    node = ExecutableNode(id="n", type="dom.sequence", config={"dom_action_sequence": [
        {"action": "goto", "target": "https://f.example/"}]})
    out = run(execute_dom_sequence(node, {}, {"page": page, "dom_action_delay_ms": 0}))
    assert "error" not in out


def test_challenge_page_is_reported_as_blocked():
    page = FakeBrowserPage({"https://f.example/": lambda: {"title": "Just a moment...", "elements": {}}})
    node = ExecutableNode(id="n", type="dom.sequence", config={"dom_action_sequence": [
        {"action": "goto", "target": "https://f.example/"}]})
    out = run(execute_dom_sequence(node, {}, {"page": page, "dom_action_delay_ms": 0}))
    assert out["blocked"] is True and out["blocker"]["kind"] == "cloudflare_challenge"


# ─── run modes, sessions, executors ─────────────────────────────────────────


def test_default_run_is_a_labelled_dry_run_that_still_checks_templates():
    wf = {"id": "w", "name": "w", "nodes": [
        {"id": "a", "name": "a", "type": "dom.sequence", "data": {"dom_action_sequence": [
            {"action": "goto", "target": "https://f.example/"},
            {"action": "fill", "target": "#t", "value": "{{inputs.input.title}}"}]}}], "edges": []}
    out = run(convert_and_execute(Workflow(**wf), {}))
    assert out["mode"] == "dry_run"
    assert out["success"] is False
    assert "unresolved template '{{inputs.input.title}}'" in out["error"]


def test_editor_actions_list_runs_live_instead_of_one_empty_click():
    page = FakeBrowserPage({"https://f.example/": lambda: {"elements": {"#q": FakeElement(), "#go": FakeElement()}}})
    wf = {"id": "w", "name": "w", "nodes": [
        {"id": "a", "name": "a", "type": "dom_action", "data": {"url": "https://f.example/", "actions": [
            {"selector": "#q", "actionType": "type", "value": "hello"},
            {"selector": "#go", "actionType": "click"}]}}], "edges": []}
    out = execute(wf, page, mode="live")
    assert out["success"] is True, out["error"]
    assert ("fill", "#q", "hello") in page.log and ("click", "#go") in page.log


def test_nodes_in_one_session_share_the_page_across_the_run():
    created = []

    def factory(session, config):
        page = FakeBrowserPage(listing_site())
        created.append(session)
        return page

    wf = Workflow(**{"id": "w", "name": "w", "nodes": [
        {"id": "a", "name": "a", "type": "dom.sequence", "data": {"session": "s", "dom_action_sequence": [
            {"action": "goto", "target": "https://listings.example/post"},
            {"action": "fill", "target": "#title", "value": "Desk"}]}},
        {"id": "b", "name": "b", "type": "dom.sequence", "data": {"session": "s", "dom_action_sequence": [
            {"action": "capture", "target": "#title", "mode": "value", "save_as": "title"}]}}],
        "edges": [{"id": "e", "source": "a", "target": "b"}]})
    plan = WorkflowPlanner().plan(legacy_workflow_to_composition(wf))
    ctx = {"execution_options": {"mode": "live"}, "dom_action_delay_ms": 0,
           "browser_sessions": dom_engine.BrowserSessionPool(page_factory=factory)}
    out = run(WorkflowExecutor().execute(plan, ctx))
    assert out["success"] is True, out["error"]
    assert created == ["s"]
    assert out["node_results"]["b"]["title"] == "Desk"


def test_missing_executor_is_an_error_not_a_silent_pass_through():
    executor = WorkflowExecutor()
    node = ExecutableNode(id="x", type="mystery", executor_id="does.not.exist")
    out = run(executor._execute_node(node, {"input": 1}, {}))
    assert "No executor registered" in out["error"]


def test_dom_nodes_are_not_retried_by_default():
    wf = Workflow(**{"id": "w", "name": "w", "nodes": [
        {"id": "a", "name": "a", "type": "dom.sequence", "data": {"dom_action_sequence": [
            {"action": "goto", "target": "https://f.example/"}]}}], "edges": []})
    plan = WorkflowPlanner().plan(legacy_workflow_to_composition(wf))
    assert plan.nodes["a"].max_retries == 0


# ─── molecules ───────────────────────────────────────────────────────────────


def test_library_molecules_load_and_alias_old_node_types():
    ids = {m.id for m in molecule_library.list_molecules()}
    assert {"chat-ui.gemini-deep-research", "chat-ui.gemini-prompt", "chat-ui.perplexity-search",
            "chat-ui.prompt-and-capture"} <= ids
    assert molecule_library.find_by_alias("dom.gemini.deep_research").id == "chat-ui.gemini-deep-research"


def test_molecule_used_twice_expands_independently_with_its_own_params():
    sg = {"id": "say", "params": [{"name": "word", "type": "string"}],
          "input_ports": [], "output_ports": [{"name": "out", "direction": "output", "internal_node_id": "n", "internal_port": "output"}],
          "nodes": [{"id": "n", "type": "data_source.inline", "config": {"value": "{{params.word}}"}}], "edges": []}
    wf = Workflow(**{"id": "w", "name": "w", "subgraphs": {"say": sg}, "nodes": [
        {"id": "one", "name": "one", "type": "subgraph.invoke", "data": {"subgraph_id": "say", "params": {"word": "hello"}}},
        {"id": "two", "name": "two", "type": "molecule", "data": {"subgraph_id": "say", "params": {"word": "world"}}},
    ], "edges": []})
    out = run(convert_and_execute(wf, {}))
    assert out["success"] is True, out["error"]
    assert out["node_results"]["one__n"]["output"] == "hello"
    assert out["node_results"]["two__n"]["output"] == "world"


def test_molecule_param_errors_are_plan_errors():
    sg = {"id": "say", "params": [{"name": "word"}], "nodes": [{"id": "n", "type": "data_source.inline", "config": {}}]}
    wf = Workflow(**{"id": "w", "name": "w", "subgraphs": {"say": sg}, "nodes": [
        {"id": "one", "name": "one", "type": "subgraph.invoke", "data": {"subgraph_id": "say"}}], "edges": []})
    with pytest.raises(ValueError, match="needs param 'word'"):
        WorkflowPlanner().plan(legacy_workflow_to_composition(wf))


def test_old_gemini_node_type_still_dry_runs_from_the_library_molecule():
    wf = Workflow(**{"id": "w", "name": "w", "nodes": [
        {"id": "r", "name": "r", "type": "provider", "inputs": {"provider_type": "gemini_deep_research", "query": "q?"}}],
        "edges": []})
    out = run(convert_and_execute(wf, {"dom_dry_run": True}))
    assert out["success"] is True
    actions = out["node_results"]["r"]["actions"]
    assert actions[0] == {"action": "goto", "target": "https://gemini.google.com/app"}
    assert actions[2]["value"] == "q?"


# ─── acceptance workflows ────────────────────────────────────────────────────


def test_acceptance_listing_post(upload_root):
    page = FakeBrowserPage(listing_site())
    out = execute(load_fixture("listing-post"), page)
    assert out["success"] is True, out["error"]
    assert out["mode"] == "live"
    assert out["node_results"]["publish"]["listing_url"] == "https://listings.example/item/123"
    assert ("select", "select[name=category]", ["furniture"]) in page.log
    assert ("fill", "#title", "Oak desk") in page.log
    assert ("upload", "input[type=file]", ["desk-1.jpg", "desk-2.jpg"]) in page.log
    assert page.visits == ["https://listings.example/post", "https://listings.example/post/review",
                           "https://listings.example/confirm/123"]


def test_acceptance_gemini_deep_research():
    page = FakeBrowserPage(chat_site())
    out = execute(load_fixture("gemini-deep-research"), page)
    assert out["success"] is True, out["error"]
    report = out["node_results"]["research__run"]
    assert report["result"] == "Answer for: How do workflow builders model reusable browser steps?"
    assert page.visits[0] == "https://gemini.google.com/app"


def test_acceptance_youtube_link_through_a_gem():
    page = FakeBrowserPage(chat_site())
    out = execute(load_fixture("youtube-via-gem"), page)
    assert out["success"] is True, out["error"]
    answer = out["node_results"]["gem__run"]["result"]
    assert answer.startswith("Answer for: Summarize this video")
    assert "watch?v=abc123XYZ09" in answer
    assert page.visits[0] == "https://gemini.google.com/gem/video-summarizer"


def test_acceptance_workflows_dry_run_without_a_browser(upload_root):
    for name in ("listing-post", "gemini-deep-research", "youtube-via-gem"):
        wf = load_fixture(name)
        wf["execution_options"] = {"mode": "dry_run"}
        out = run(convert_and_execute(Workflow(**wf), {}))
        assert out["success"] is True, (name, out["error"])
        assert out["mode"] == "dry_run"


# --- Editor round trip -------------------------------------------------------

def test_edge_ports_survive_the_api_model_and_reach_the_plan():
    """The editor sends React Flow sourceHandle/targetHandle; they must not be dropped."""
    wf = Workflow(**{
        "id": "ports",
        "name": "ports",
        "nodes": [
            {"id": "q", "name": "Query", "type": "dataSource", "data": {"source_type": "mock", "mock_data": "hello"}},
            {"id": "m", "name": "Research", "type": "molecule",
             "data": {"subgraph_id": "chat-ui.gemini-deep-research", "params": {"auth_profile": ""}}},
        ],
        "edges": [{"id": "e1", "source": "q", "target": "m", "targetHandle": "query"}],
    })
    assert wf.edges[0].targetHandle == "query"
    assert wf.model_dump()["edges"][0]["targetHandle"] == "query"
    composition = legacy_workflow_to_composition(wf)
    assert composition.edges[0].target_port == "query"


def test_editor_saved_dom_node_runs_from_its_step_list(upload_root):
    """The shape the editor saves: React Flow node data holding dom_action_sequence."""
    page = FakeBrowserPage({
        "https://shop.example/new": lambda: {"title": "New", "elements": {
            "#title": FakeElement(),
            "#go": FakeElement("Go", navigates_to="https://shop.example/done"),
        }},
        "https://shop.example/done": lambda: {"title": "Done", "elements": {"h1": FakeElement("Posted")}},
    })
    wf = Workflow(**{
        "id": "editor-shape",
        "name": "editor shape",
        "nodes": [{
            "id": "dom_action-1", "name": "Post", "type": "dom_action",
            "position": {"x": 10, "y": 20},
            "data": {
                "type": "dom_action", "name": "Post", "session": "shop",
                "dom_action_sequence": [
                    {"action": "goto", "target": "https://shop.example/new"},
                    {"action": "fill", "target": "#title", "value": "Desk lamp"},
                    {"action": "click", "target": "#go"},
                    {"action": "capture", "target": "h1", "save_as": "heading"},
                ],
            },
        }],
        "edges": [],
    })
    plan = WorkflowPlanner().plan(legacy_workflow_to_composition(wf))
    node = plan.nodes["dom_action-1"]
    assert node.type == "dom.sequence"
    assert node.config["session"] == "shop"
    out = run(execute_dom_sequence(node, {}, {"page": page, "dom_action_delay_ms": 0}))
    assert not out.get("error"), out
    assert out["heading"] == "Posted"
    assert page.url == "https://shop.example/done"
    assert ("fill", "#title", "Desk lamp") in page.log

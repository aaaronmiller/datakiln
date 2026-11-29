"""
DataKiln DAG Executor — Schema-Driven Workflow Execution Engine
================================================================

Takes a WorkflowComposition (or legacy Workflow model), validates it
through the WorkflowPlanner, and executes it via the WorkflowExecutor.

Key design points
-----------------
  • Planner phase:   Flattens subgraphs, validates port types, resolves
                      topological order, check default/fallback inputs.
  • Execute phase:   Steps through the plan, invokes the right executor
                      for each node, routes data through edges (applying
                      transformers where declared), and collects results.
  • Executor registry:  Loose coupling — node types declare an executor ID
                      (e.g. "llm.chat", "web.fetch") and the registry maps
                      that ID to a callable.  Easy to extend.
  • Turing-complete:  SubgraphInvocation nodes are expanded at plan time,
                      giving arbitrary nesting.  Condition + merge + loop
                      structures can model any finite computation.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import subprocess
import time
import uuid
from copy import deepcopy
from collections import defaultdict, deque
from datetime import datetime
from pathlib import Path
from typing import (Any, Awaitable, Callable, Dict, List, Optional,
                    Set, Tuple, Union)

from app.models.workflow import Workflow, Node as LegacyNode, Edge as LegacyEdge
from app.models.workflow_schema import (
    BUILTIN_NODE_DEFS,
    DataType,
    EdgeInstance,
    EdgeMode,
    ExecutableEdge,
    ExecutableNode,
    ExecutionPlan,
    NodeDef,
    NodeInstance,
    Port,
    PortDirection,
    PromptRole,
    Subgraph,
    SubgraphInvocation,
    TransformerSpec,
    WorkflowComposition,
    WorkflowSchemaRegistry,
    default_registry,
)
from app.utils.safe_eval import safe_boolean_eval
from app.services import dom_engine
from app.services import molecule_library
from app.utils.security import safe_child_path, safe_resolve_path, validate_public_url
try:
    from nodes.aggregate_node import AggregateNode
    from nodes.condition_node import ConditionNode
    from nodes.data_source_node import DataSourceNode
    from nodes.dom_action_node import DomActionNode
    from nodes.export_node import ExportNode
    from nodes.filter_node import FilterNode
    from nodes.join_node import JoinNode
    from nodes.prompt_node import PromptNode
    from nodes.provider_node import ProviderNode
    from nodes.transform_node import TransformNode
    from nodes.union_node import UnionNode
except Exception:
    from backend.nodes.aggregate_node import AggregateNode
    from backend.nodes.condition_node import ConditionNode
    from backend.nodes.data_source_node import DataSourceNode
    from backend.nodes.dom_action_node import DomActionNode
    from backend.nodes.export_node import ExportNode
    from backend.nodes.filter_node import FilterNode
    from backend.nodes.join_node import JoinNode
    from backend.nodes.prompt_node import PromptNode
    from backend.nodes.provider_node import ProviderNode
    from backend.nodes.transform_node import TransformNode
    from backend.nodes.union_node import UnionNode

logger = logging.getLogger(__name__)


DomAutomationBlocked = dom_engine.DomAutomationBlocked


class DataFlowConnection:
    def __init__(
        self,
        source_node_id: str,
        target_node_id: str,
        source_output_key: str = "output",
        target_input_key: str = "input",
    ):
        self.source_node_id = source_node_id
        self.target_node_id = target_node_id
        self.source_output_key = source_output_key
        self.target_input_key = target_input_key


class ExecutionResult:
    def __init__(
        self,
        node_id: str,
        success: bool,
        outputs: Optional[Dict[str, Any]] = None,
        error: Optional[str] = None,
        execution_time: float = 0.0,
        metadata: Optional[Dict[str, Any]] = None,
    ):
        self.node_id = node_id
        self.success = success
        self.outputs = outputs or {}
        self.error = error
        self.execution_time = execution_time
        self.metadata = metadata or {}


class WorkflowExecutionContext:
    def __init__(
        self,
        execution_id: str = "",
        workflow_id: str = "",
        global_inputs: Optional[Dict[str, Any]] = None,
        global_context: Optional[Dict[str, Any]] = None,
        node_results: Optional[Dict[str, ExecutionResult]] = None,
        data_flow: Optional[Dict[str, Dict[str, Any]]] = None,
        execution_options: Optional[Dict[str, Any]] = None,
    ):
        self.execution_id = execution_id
        self.workflow_id = workflow_id
        self.global_inputs = global_inputs or global_context or {}
        self.global_context = self.global_inputs
        self.node_results = node_results or {}
        self.data_flow = data_flow or {}
        self.execution_options = execution_options or {}


# ╔══════════════════════════════════════════════════════════════════════════════╗
# ║  TRANSFORMER REGISTRY                                                      ║
# ╚══════════════════════════════════════════════════════════════════════════════╝

TransformerFunc = Callable[[Any, Dict[str, Any]], Any]


class TransformerRegistry:
    """Registry of data transformer functions."""

    def __init__(self):
        self._transformers: Dict[str, TransformerFunc] = {}
        self._register_builtins()

    def _register_builtins(self):
        self.register("identity", lambda v, p: v)
        self.register("json_to_yaml", lambda v, p: _jsontoyaml(v))
        self.register("markdown_to_html", lambda v, p: _mdtohtml(v))
        self.register("html_to_markdown", lambda v, p: _htmltomd(v))
        self.register("text_chunk", lambda v, p: _textchunk(v, p))
        self.register("resolve_template", lambda v, p: _resolvetmpl(v, p))

    def register(self, tid: str, fn: TransformerFunc):
        self._transformers[tid] = fn

    def get(self, tid: str) -> Optional[TransformerFunc]:
        return self._transformers.get(tid)

    def apply(self, spec: TransformerSpec, value: Any) -> Any:
        fn = self.get(spec.transformer_id)
        if fn is None:
            raise ValueError(f"Unknown transformer: {spec.transformer_id}")
        return fn(value, spec.params)


def _jsontoyaml(v: Any) -> str:
    import yaml
    return yaml.dump(json.loads(v) if isinstance(v, str) else v, default_flow_style=False)


def _mdtohtml(v: str) -> str:
    import markdown
    return markdown.markdown(v)


def _htmltomd(v: str) -> str:
    import html2text
    return html2text.html2text(v)


def _textchunk(v: str, params: Dict[str, Any]) -> List[str]:
    chunk_size = params.get("chunk_size", 2000)
    overlap = params.get("overlap", 100)
    chunks = []
    start = 0
    while start < len(v):
        end = min(start + chunk_size, len(v))
        chunks.append(v[start:end])
        start += chunk_size - overlap
    return chunks


def _resolvetmpl(v: Any, params: Dict[str, Any]) -> str:
    template = params.get("template", "{value}")
    return template.replace("{value}", str(v))


TRANSFORMER_REGISTRY = TransformerRegistry()


# ╔══════════════════════════════════════════════════════════════════════════════╗
# ║  EXECUTOR REGISTRY  —  maps executor_id → callable                          ║
# ╚══════════════════════════════════════════════════════════════════════════════╝

ExecutorFunc = Callable[
    [ExecutableNode, Dict[str, Any], Dict[str, Any]],
    "Awaitable[Dict[str, Any]]",
]


class ExecutorRegistry:
    """Maps executor IDs to async callables that execute a node."""

    def __init__(self):
        self._executors: Dict[str, ExecutorFunc] = {}

    def _resolve(self):
        """Lazy-resolve executors by looking up the global scope."""
        import sys
        mod = sys.modules.get(__name__) or globals()
        mapping = {
            "llm.chat": "execute_llm_chat",
            "web.fetch": "execute_web_fetch",
            "dom.sequence": "execute_dom_sequence",
            "youtube.transcript": "execute_youtube_transcript",
            "code.run": "execute_code_run",
            "subgraph.expand": "execute_subgraph_invoke",
            "control.delay": "execute_control_delay",
            "logic.merge": "execute_logic_merge",
        }
        for eid, func_name in mapping.items():
            fn = getattr(mod, func_name, None)
            if fn:
                self._executors[eid] = fn
            elif eid not in self._executors:
                self._executors[eid] = None

    def register(self, eid: str, fn: ExecutorFunc):
        self._executors[eid] = fn

    def get(self, eid: str) -> Optional[ExecutorFunc]:
        if eid not in self._executors:
            self._resolve()
        return self._executors.get(eid)


# (EXECUTOR_REGISTRY singleton is instantiated at end of file, after all
#  executor functions are defined.)


# ╔══════════════════════════════════════════════════════════════════════════════╗
# ║  BUILT-IN EXECUTORS                                                         ║
# ╚══════════════════════════════════════════════════════════════════════════════╝

GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
PERPLEXITY_API_KEY = os.environ.get("PERPLEXITY_API_KEY", "")


DOM_ALIAS_TYPES = {"dom.gemini.deep_research", "dom.perplexity.pro_search"}


def _alias_molecule_config(node_type: str, overrides: Optional[Dict[str, Any]] = None) -> Optional[Dict[str, Any]]:
    """Config of the single DOM node inside the molecule that aliases ``node_type``.

    Older node types such as ``dom.gemini.deep_research`` no longer carry
    selectors in code; the steps come from ``backend/data/molecules``.
    """
    molecule = molecule_library.find_by_alias(node_type)
    if molecule is None:
        return None
    dom_nodes = [n for n in molecule.nodes if n.type == "dom.sequence"]
    if len(dom_nodes) != 1:
        return None
    supplied = {k: v for k, v in (overrides or {}).items() if k in {p.name for p in molecule.params}}
    params = molecule_library.resolve_params(molecule, supplied)
    return dom_engine.render_params(deepcopy(dom_nodes[0].config), params)


async def execute_llm_chat(
    node: ExecutableNode,
    inputs: Dict[str, Any],
    context: Dict[str, Any],
) -> Dict[str, Any]:
    """Execute an LLM chat request.

    Supports:
      - provider: gemini | openai | perplexity
      - system_prompt, user_prompt, messages ports
    """
    provider = node.config.get("provider", "gemini").lower()
    model = node.config.get("model", "gemini-2.0-flash")
    temperature = node.config.get("temperature", 0.7)
    max_tokens = node.config.get("max_tokens", 4096)

    # Build the message array respecting prompt roles
    system = inputs.get("system_prompt") or node.system_prompt or ""
    user = inputs.get("user_prompt") or node.user_prompt or ""
    messages_raw = inputs.get("messages", [])

    messages = []
    if system:
        messages.append({"role": "system", "content": system})
    if messages_raw and isinstance(messages_raw, list):
        for m in messages_raw:
            if isinstance(m, dict) and "role" in m and "content" in m:
                messages.append(m)
    if user:
        messages.append({"role": "user", "content": user})
    if not messages:
        # Fallback: use any string input as user message
        for v in inputs.values():
            if isinstance(v, str) and len(v) > 10:
                messages.append({"role": "user", "content": v})
                break
    if not messages:
        return {"response": "", "metadata": {"error": "No input messages provided"}}

    if provider == "gemini":
        return await _call_gemini(model, messages, temperature, max_tokens)
    elif provider == "perplexity":
        return await _call_perplexity(model, messages, max_tokens)
    elif provider == "openai":
        return await _call_openai(model, messages, temperature, max_tokens)
    else:
        return {"response": "", "metadata": {"error": f"Unknown provider: {provider}"}}


async def _call_gemini(
    model: str, messages: List[Dict[str, str]], temperature: float, max_tokens: int
) -> Dict[str, Any]:
    if not GEMINI_API_KEY:
        return {
            "response": "[Gemini API key not configured]",
            "metadata": {"provider": "gemini", "error": "No API key"},
        }
    try:
        import google.generativeai as genai

        genai.configure(api_key=GEMINI_API_KEY)
        # Convert messages to Gemini format
        gemini_messages = []
        for m in messages:
            if m["role"] == "system":
                gemini_messages.append({"role": "user", "parts": [m["content"]]})
                gemini_messages.append({"role": "model", "parts": ["Understood."]})
            elif m["role"] == "assistant":
                gemini_messages.append({"role": "model", "parts": [m["content"]]})
            else:
                gemini_messages.append({"role": "user", "parts": [m["content"]]})

        gen_model = genai.GenerativeModel(model_name=model)
        chat = gen_model.start_chat(history=gemini_messages[:-1] if len(gemini_messages) > 1 else [])
        last_msg = gemini_messages[-1]["parts"][0] if gemini_messages else ""
        response = chat.send_message(last_msg)
        return {
            "response": response.text,
            "metadata": {"provider": "gemini", "model": model},
        }
    except Exception as e:
        logger.warning(f"Gemini call failed: {e}")
        # Fallback to mock response for development
        return {
            "response": f"[Gemini would respond to: {gemini_messages[-1]['parts'][0][:100] if gemini_messages else '...'}...]",
            "metadata": {"provider": "gemini", "model": model, "error": str(e), "fallback": True},
        }


async def _call_perplexity(
    model: str, messages: List[Dict[str, str]], max_tokens: int
) -> Dict[str, Any]:
    if not PERPLEXITY_API_KEY:
        return {
            "response": "[Perplexity API key not configured]",
            "metadata": {"provider": "perplexity", "error": "No API key"},
        }
    try:
        import httpx

        headers = {
            "Authorization": f"Bearer {PERPLEXITY_API_KEY}",
            "Content-Type": "application/json",
        }
        payload = {"model": model, "messages": messages, "max_tokens": max_tokens}
        async with httpx.AsyncClient() as client:
            resp = await client.post(
                "https://api.perplexity.ai/chat/completions",
                headers=headers, json=payload, timeout=60,
            )
            data = resp.json()
            return {
                "response": data["choices"][0]["message"]["content"],
                "metadata": {"provider": "perplexity", "model": model},
            }
    except Exception as e:
        return {
            "response": f"[Perplexity error: {e}]",
            "metadata": {"provider": "perplexity", "error": str(e)},
        }


async def _call_openai(
    model: str, messages: List[Dict[str, str]], temperature: float, max_tokens: int
) -> Dict[str, Any]:
    api_key = os.environ.get("OPENAI_API_KEY", "")
    if not api_key:
        return {
            "response": "[OpenAI API key not configured]",
            "metadata": {"provider": "openai", "error": "No API key"},
        }
    try:
        import httpx

        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }
        payload = {
            "model": model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        async with httpx.AsyncClient() as client:
            resp = await client.post(
                "https://api.openai.com/v1/chat/completions",
                headers=headers, json=payload, timeout=60,
            )
            data = resp.json()
            return {
                "response": data["choices"][0]["message"]["content"],
                "metadata": {"provider": "openai", "model": model},
            }
    except Exception as e:
        return {
            "response": f"[OpenAI error: {e}]",
            "metadata": {"provider": "openai", "error": str(e)},
        }


async def execute_web_fetch(
    node: ExecutableNode,
    inputs: Dict[str, Any],
    context: Dict[str, Any],
) -> Dict[str, Any]:
    """Fetch content from a URL."""
    import httpx

    url = inputs.get("url") or node.config.get("url", "")
    if not url:
        return {"data": "", "content_type": "", "status_code": 0, "error": "No URL provided"}
    try:
        url = validate_public_url(str(url))
    except ValueError as e:
        return {"data": "", "content_type": "", "status_code": 0, "error": str(e)}

    method = node.config.get("method", "GET").upper()
    headers = inputs.get("headers", {}) or node.config.get("headers", {})
    timeout_s = node.config.get("timeout_ms", 30000) / 1000

    try:
        async with httpx.AsyncClient() as client:
            resp = await client.request(method, url, headers=headers, timeout=timeout_s)
            return {
                "data": resp.text,
                "content_type": resp.headers.get("content-type", ""),
                "status_code": resp.status_code,
            }
    except Exception as e:
        return {"data": "", "content_type": "", "status_code": 0, "error": str(e)}


DOM_BROWSER_OPTION_KEYS = (
    "headless", "auth_profile", "storage_state_path", "user_data_dir",
    "browser_timeout_ms", "user_agent", "viewport",
)


def _dom_mode(context: Dict[str, Any]) -> str:
    """Resolve the run mode. ``live`` drives a browser; ``dry_run`` only plans.

    Order: execution_options.mode, then the older ``dom_dry_run`` flag, then
    live when a page was supplied, else dry_run (nothing is posted by accident).
    """
    opts = context.get("execution_options") or {}
    mode = opts.get("mode") or context.get("mode")
    if mode in {"dry_run", "live"}:
        return mode
    flag = context.get("dom_dry_run", opts.get("dom_dry_run"))
    if flag is not None:
        return "dry_run" if flag else "live"
    return "live" if context.get("page") is not None else "dry_run"


def _dom_browser_options(context: Dict[str, Any], config: Dict[str, Any]) -> Dict[str, Any]:
    """Merge browser options: node config wins over execution_options over context."""
    opts = context.get("execution_options") or {}
    merged: Dict[str, Any] = {}
    for key in DOM_BROWSER_OPTION_KEYS:
        for source in (config, opts, context):
            value = source.get(key)
            if value not in (None, ""):
                merged[key] = value
                break
    for key in ("storage_state_path", "user_data_dir"):
        if merged.get(key):
            merged[key] = str(safe_resolve_path(merged[key]))
    merged.setdefault("user_agent", _dom_user_agent(context, config))
    return merged


def _dom_url_guard(url: str) -> str:
    """Public URLs only. Loopback is allowed when DATAKILN_ALLOW_LOCAL_URLS=1 (tests)."""
    if os.environ.get("DATAKILN_ALLOW_LOCAL_URLS") == "1":
        from urllib.parse import urlparse

        host = (urlparse(url).hostname or "").lower()
        if host in {"127.0.0.1", "localhost", "::1"} and url.startswith(("http://", "https://")):
            return url
    return validate_public_url(url)


def _dom_scope(node: ExecutableNode, inputs: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "inputs": dict(inputs),
        "params": dict(node.config.get("params") or {}),
        "steps": {},
        "run": {
            "execution_id": context.get("execution_id", ""),
            "workflow_id": context.get("workflow_id", ""),
            "node_id": node.id,
            "timestamp": datetime.utcnow().isoformat() + "Z",
        },
    }


async def execute_dom_sequence(
    node: ExecutableNode,
    inputs: Dict[str, Any],
    context: Dict[str, Any],
) -> Dict[str, Any]:
    """Run (or dry-run) a node's DOM steps with the generic step engine.

    Nodes that name the same ``session`` share one browser page for the whole
    run (see ``WorkflowExecutor.execute``), so atoms can be chained across
    nodes. Every ``save_as`` value becomes a named output of the node.
    """
    steps = node.config.get("dom_action_sequence") or []
    if not steps and node.type in DOM_ALIAS_TYPES:
        steps = (_alias_molecule_config(node.type) or {}).get("dom_action_sequence", [])
    mode = _dom_mode(context)
    scope = _dom_scope(node, inputs, context)

    problems = dom_engine.validate_steps(steps)
    if not steps:
        problems.append("node has no DOM steps")
    planned = dom_engine.dry_run_plan(steps, scope)
    template_errors = [s["_status"] for s in planned if s["_status"] != "ok"]

    if mode == "dry_run":
        errors = problems + template_errors
        result = {
            "result": f"[dry-run:{node.type}] {inputs.get('query') or inputs.get('input') or ''}".strip(),
            "actions": [{k: v for k, v in s.items() if not k.startswith("_")} for s in planned],
            "outputs": {},
            "metadata": {"dry_run": True, "mode": "dry_run", "action_count": len(planned)},
        }
        if errors:
            result["error"] = "; ".join(errors)
        return result

    if problems:
        return {"result": "", "actions": steps, "error": "; ".join(problems),
                "metadata": {"dry_run": False, "mode": "live"}}

    session = str(node.config.get("session") or "default")
    supplied_page = context.get("page")
    pool: Optional[dom_engine.BrowserSessionPool] = context.get("browser_sessions")
    own_pool = pool is None
    if own_pool:
        factory = (lambda _s, _c: supplied_page) if supplied_page is not None else None
        pool = dom_engine.BrowserSessionPool(page_factory=factory)

    browser_options = _dom_browser_options(context, node.config)
    metadata: Dict[str, Any] = {
        "dry_run": False,
        "mode": "live",
        "session": session,
        "headless": bool(browser_options.get("headless", True)),
        "auth_state": _dom_auth_state(context, node.config),
    }
    try:
        page = await pool.page(session, browser_options)
        metadata.update(pool.metadata(session))
        if supplied_page is not None:
            metadata["auth_state"] = _dom_auth_state(context, node.config)

        async def blocker(p: Any) -> Optional[Dict[str, Any]]:
            return await _detect_dom_blocker(p, context, node.config)

        delay = node.config.get("dom_action_delay_ms", context.get("dom_action_delay_ms",
                                (context.get("execution_options") or {}).get("dom_action_delay_ms")))
        defaults = {"timeout_ms": node.config.get("timeout_ms")}
        if delay is not None:
            defaults["delay_before_ms"] = delay
        runner = dom_engine.StepRunner(
            page,
            dom_engine.SelectorResolver.from_registry(context.get("selectors_registry") or _default_selector_registry()),
            scope,
            url_guard=_dom_url_guard,
            defaults=defaults,
            blocker_detector=blocker,
        )
        try:
            outcome = await runner.run(steps)
        except dom_engine.DomAutomationBlocked as e:
            return {
                "result": runner.captured,
                "actions": steps,
                "outputs": dict(scope["steps"]),
                "step_log": runner.log,
                "error": e.blocker["message"],
                "blocked": True,
                "blocker": e.blocker,
                "metadata": metadata,
            }
        except dom_engine.StepError as e:
            return {
                "result": runner.captured,
                "actions": steps,
                "outputs": dict(scope["steps"]),
                "step_log": runner.log,
                "error": str(e),
                "failed_step": e.index,
                "metadata": metadata,
            }
        saved = outcome["outputs"]
        return {
            **{k: v for k, v in saved.items() if k not in {"result", "actions", "outputs", "metadata", "error"}},
            "result": outcome["result"],
            "actions": steps,
            "outputs": saved,
            "step_log": outcome["step_log"],
            "metadata": metadata,
        }
    except Exception as e:
        return {"result": "", "actions": steps, "error": str(e), "metadata": metadata}
    finally:
        if own_pool:
            await pool.close()


_SELECTOR_REGISTRY_CACHE: Dict[str, Any] = {}


def _default_selector_registry() -> Any:
    if "registry" not in _SELECTOR_REGISTRY_CACHE:
        try:
            from dom_selectors import default_registry  # type: ignore
        except Exception:
            try:
                from backend.dom_selectors import default_registry  # type: ignore
            except Exception:
                default_registry = None
        _SELECTOR_REGISTRY_CACHE["registry"] = default_registry
    return _SELECTOR_REGISTRY_CACHE["registry"]


def _dom_auth_state(context: Dict[str, Any], config: Dict[str, Any]) -> str:
    opts = context.get("execution_options") or {}
    if context.get("user_data_dir") or config.get("user_data_dir") or opts.get("user_data_dir"):
        return "persistent_profile"
    if context.get("storage_state_path") or config.get("storage_state_path") or opts.get("storage_state_path"):
        return "storage_state"
    if config.get("auth_profile") or opts.get("auth_profile"):
        return "auth_profile"
    if context.get("page"):
        return "supplied_page"
    return "none"


def _dom_user_agent(context: Dict[str, Any], config: Dict[str, Any]) -> str:
    return context.get("user_agent") or config.get("user_agent") or (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
    )


async def _detect_dom_blocker(
    page: Any,
    context: Dict[str, Any],
    config: Dict[str, Any],
) -> Optional[Dict[str, Any]]:
    if context.get("ignore_dom_blockers", config.get("ignore_dom_blockers", False)):
        return None
    return await dom_engine.detect_blocker(page)


async def execute_youtube_transcript(
    node: ExecutableNode,
    inputs: Dict[str, Any],
    context: Dict[str, Any],
) -> Dict[str, Any]:
    """Extract YouTube transcript from a video URL or ID."""
    url_or_id = inputs.get("url", "")
    if not url_or_id:
        return {"transcript": "", "segments": [], "metadata": {"error": "No URL provided"}}

    # Extract video ID
    video_id = url_or_id
    if "youtube.com" in url_or_id or "youtu.be" in url_or_id:
        import urllib.parse
        parsed = urllib.parse.urlparse(url_or_id)
        if parsed.hostname == "youtu.be":
            video_id = parsed.path.lstrip("/")
        else:
            qs = urllib.parse.parse_qs(parsed.query)
            video_id = qs.get("v", [video_id])[0]

    try:
        from youtube_transcript_api import YouTubeTranscriptApi

        api = YouTubeTranscriptApi()
        transcript = api.fetch(video_id, languages=["en"])
        segments = []
        text_parts = []
        for entry in transcript:
            segments.append({
                "start": entry.start,
                "duration": getattr(entry, "duration", 0),
                "text": entry.text,
            })
            text_parts.append(entry.text)
        full_text = " ".join(text_parts)
        return {
            "transcript": full_text,
            "segments": segments,
            "metadata": {"video_id": video_id, "word_count": len(full_text.split())},
        }
    except Exception as e:
        return {"transcript": "", "segments": [], "metadata": {"video_id": video_id, "error": str(e)}}


async def execute_code_run(
    node: ExecutableNode,
    inputs: Dict[str, Any],
    context: Dict[str, Any],
) -> Dict[str, Any]:
    """Execute a code/logic node (condition, merge, transform, etc.)."""

    node_type = node.type

    if node_type == "logic.condition":
        return _execute_condition(node, inputs, context)
    elif node_type == "logic.merge":
        return _execute_merge(node, inputs, context)
    elif node_type == "data_source.inline":
        value = node.config.get("value", inputs.get("value", inputs.get("mock_data", inputs.get("input", ""))))
        return {"output": value}
    elif node_type == "code.youtube_id_extract":
        return _execute_youtube_id_extract(node, inputs, context)
    elif node_type.startswith("transform."):
        return _execute_transform(node, inputs, context)
    elif node_type == "export.file":
        return _execute_export(node, inputs, context)
    elif node_type == "data_source.web":
        # Route to web fetch executor
        return await execute_web_fetch(node, inputs, context)

    # Default: pass inputs through as outputs
    return {"output": inputs, **inputs}


def _execute_youtube_id_extract(
    node: ExecutableNode,
    inputs: Dict[str, Any],
    context: Dict[str, Any],
) -> Dict[str, Any]:
    text = str(inputs.get("input", ""))
    pattern = re.compile(
        r"(?:youtu\.be/|youtube\.com/(?:watch\?v=|embed/|shorts/))([A-Za-z0-9_-]{6,})"
    )
    ids = []
    for match in pattern.finditer(text):
        video_id = match.group(1).split("&", 1)[0]
        if video_id not in ids:
            ids.append(video_id)
    if not node.config.get("extract_all", True) and ids:
        ids = ids[:1]
    return {"ids": ids, "output": ids}


def _execute_condition(
    node: ExecutableNode,
    inputs: Dict[str, Any],
    context: Dict[str, Any],
) -> Dict[str, Any]:
    """Evaluate a DKEL condition expression."""
    expr = node.config.get("condition", "")
    input_data = inputs.get("input", inputs)

    if not expr:
        return {"true": input_data, "false": None, "evaluated": False, "error": "No condition"}

    try:
        result = _evaluate_dkel(expr, input_data)
        if result:
            return {"true": input_data, "false": None, "evaluated": True, "result": True}
        else:
            return {"true": None, "false": input_data, "evaluated": True, "result": False}
    except Exception as e:
        return {"true": input_data, "false": None, "evaluated": False, "error": str(e)}


def _evaluate_dkel(expr: str, data: Any) -> bool:
    """Minimal DKEL evaluator for boolean expressions.

    Supports: comparisons (===, !==, >, >=, <, <=),
              logic (&&, ||, !),
              member access (a.b.c),
              array indexing (a[0]),
              .length, .includes(), .startsWith(), .endsWith().
    """
    # Build a safe scope
    scope = {"input": data, "true": True, "false": False, "null": None}

    # Transform the expression from JS-style to Python-style, then evaluate a
    # restricted AST subset. Python eval is not a sandbox, even with empty
    # builtins, because object traversal can escape the intended scope.
    py_expr = _dkel_to_python(expr)
    try:
        result = safe_boolean_eval(py_expr, scope)
        return bool(result)
    except Exception as e:
        raise ValueError(f"DKEL eval error: {e}")


def _dkel_to_python(expr: str) -> str:
    """Translate DKEL to Python expressions safely."""
    s = expr.strip()

    # === → ==
    s = s.replace("===", "==")
    # !== → !=
    s = s.replace("!==", "!=")

    # .length → len(...)  (must handle input.items.length → len(input["items"]))
    # This is tricky — we convert access patterns differently.
    # input.items.length → len(input["items"])
    # Simple approach: replace trailing .length with a special marker
    # Actually, in Python we need to convert dict access.
    # We'll use a different approach: allow . access via a wrapper class.

    # For simplicity, we convert some common patterns:
    # input.foo.bar → input["foo"]["bar"]
    s = _dot_to_bracket(s)

    # .includes(x) → x in value
    # .startsWith(x) → value.startswith(x)
    # .endsWith(x) → value.endswith(x)
    s = _method_to_python(s)

    # && → and
    s = s.replace("&&", "and")
    # || → or
    s = s.replace("||", "or")
    # ! → not
    # but only when it's a unary operator, not !=
    s = re.sub(r'(?<![=!])!(?!=)', 'not ', s)

    return s


def _dot_to_bracket(s: str) -> str:
    """Convert JS-style dotted access to Python bracket access:
    input.foo.bar → input["foo"]["bar"]  but only for identifiers.
    """
    # Replace .identifier with ["identifier"]
    result = re.sub(
        r'(\b[a-zA-Z_]\w*)\.([a-zA-Z_]\w*)',
        lambda m: f'{m.group(1)}["{m.group(2)}"]',
        s,
    )
    return result


def _method_to_python(s: str) -> str:
    """Convert JS methods to Python equivalents."""
    # .includes(x) → x in target
    s = re.sub(r'(\S+)\.includes\(([^)]+)\)', r'\2 in \1', s)
    # .startsWith(x) → \1.startswith(\2)
    s = re.sub(r'(\S+)\.startsWith\(([^)]+)\)', r'\1.startswith(\2)', s)
    # .endsWith(x) → \1.endswith(\2)
    s = re.sub(r'(\S+)\.endsWith\(([^)]+)\)', r'\1.endswith(\2)', s)
    return s


def _execute_merge(
    node: ExecutableNode,
    inputs: Dict[str, Any],
    context: Dict[str, Any],
) -> Dict[str, Any]:
    """Merge multiple input streams."""
    strategy = node.config.get("strategy", "wait_all")

    # Collect all non-None input values
    values = [v for v in inputs.values() if v is not None]

    if strategy == "wait_all":
        return {"output": values, "completed_count": len(values), "failed_count": 0}
    elif strategy == "first_n":
        n = node.config.get("first_n", 1)
        return {"output": values[:n], "completed_count": min(len(values), n), "failed_count": 0}
    else:
        return {"output": values, "completed_count": len(values), "failed_count": 0}


def _execute_transform(
    node: ExecutableNode,
    inputs: Dict[str, Any],
    context: Dict[str, Any],
) -> Dict[str, Any]:
    """Apply a data transformation."""
    operation = node.config.get("operation", "identity")
    input_data = inputs.get("input", list(inputs.values())[0] if inputs else "")

    if not isinstance(input_data, str):
        input_data = str(input_data)

    if operation == "clean":
        cleaned = re.sub(r"<[^>]+>", "", input_data)
        cleaned = re.sub(r"^\s{0,3}#{1,6}\s*", "", cleaned, flags=re.MULTILINE)
        cleaned = re.sub(r"[ \t]+", " ", cleaned).strip()
        return {"output": cleaned}

    elif operation == "html_to_markdown":
        import html2text
        return {"output": html2text.html2text(input_data)}

    elif operation == "extract_headings":
        lines = input_data.split("\n")
        headings = [l.strip() for l in lines if l.strip().startswith("#")]
        return {"output": "\n".join(headings)}

    elif operation == "extract_code_blocks":
        blocks = re.findall(r"```(?:\w+)?\n(.*?)```", input_data, re.DOTALL)
        return {"output": "\n\n".join(blocks)}

    elif operation == "wrap_in_template":
        template = node.config.get("template", "{content}")
        return {"output": template.replace("{content}", input_data)}

    else:
        return {"output": input_data}


def _execute_export(
    node: ExecutableNode,
    inputs: Dict[str, Any],
    context: Dict[str, Any],
) -> Dict[str, Any]:
    """Export data to a file."""
    data = inputs.get("data", "")
    filename = inputs.get("filename", node.config.get("path_key", "output"))
    fmt = node.config.get("format", "json")
    directory = node.config.get("directory", "data/outputs")

    project_root = Path(context.get("project_root", os.getcwd()))
    out_dir = safe_resolve_path(directory, project_root)
    out_dir.mkdir(parents=True, exist_ok=True)

    out_path = safe_child_path(out_dir, filename, project_root)

    try:
        if fmt == "json":
            content = json.dumps(data, indent=2) if not isinstance(data, str) else data
            if not str(out_path).endswith(".json"):
                out_path = out_path.with_suffix(".json")
        elif fmt == "markdown":
            content = str(data)
            if not str(out_path).endswith(".md"):
                out_path = out_path.with_suffix(".md")
        elif fmt == "yaml":
            import yaml
            content = yaml.dump(json.loads(data) if isinstance(data, str) else data)
            if not str(out_path).endswith(".yaml"):
                out_path = out_path.with_suffix(".yaml")
        elif fmt == "csv":
            import csv
            import io
            rows = data if isinstance(data, list) else [data]
            buf = io.StringIO()
            writer = csv.DictWriter(buf, fieldnames=rows[0].keys()) if rows else None
            if writer:
                writer.writeheader()
                writer.writerows(rows)
            content = buf.getvalue()
            if not str(out_path).endswith(".csv"):
                out_path = out_path.with_suffix(".csv")
        else:
            content = str(data)
            if not str(out_path).endswith(".txt"):
                out_path = out_path.with_suffix(".txt")

        out_path.write_text(content)
        try:
            display_path = str(out_path.relative_to(project_root))
        except ValueError:
            display_path = str(out_path)
        return {
            "path": display_path,
            "size": len(content),
            "format": fmt,
        }
    except Exception as e:
        return {"path": "", "size": 0, "format": fmt, "error": str(e)}


async def execute_control_delay(
    node: ExecutableNode,
    inputs: Dict[str, Any],
    context: Dict[str, Any],
) -> Dict[str, Any]:
    """Pause, then pass the input through unchanged."""
    if node.config.get("delay_seconds") is not None:
        delay_ms = float(node.config["delay_seconds"]) * 1000
    else:
        delay_ms = float(node.config.get("delay_ms", node.config.get("wait_ms", 1000)))
    if _dom_mode(context) != "dry_run":
        await asyncio.sleep(max(0.0, delay_ms) / 1000)
    value = inputs.get("input")
    return {"output": value, "delayed_ms": delay_ms}


async def execute_logic_merge(
    node: ExecutableNode,
    inputs: Dict[str, Any],
    context: Dict[str, Any],
) -> Dict[str, Any]:
    """Merge-family nodes: transform.* types use the transform engine, others merge inputs."""
    if node.type.startswith("transform."):
        return _execute_transform(node, inputs, context)
    return _execute_merge(node, inputs, context)


async def execute_subgraph_invoke(
    node: ExecutableNode,
    inputs: Dict[str, Any],
    context: Dict[str, Any],
) -> Dict[str, Any]:
    """Expand a subgraph invocation — executed during planning, not runtime."""
    return {"expanded": True, "subgraph_id": node.config.get("subgraph_id", "")}


# ╔══════════════════════════════════════════════════════════════════════════════╗
# ║  WORKFLOW PLANNER                                                           ║
# ╚══════════════════════════════════════════════════════════════════════════════╝


class WorkflowPlanner:
    """
    Converts a WorkflowComposition (or legacy Workflow) into an ExecutionPlan.

    Responsibilities:
      - Expand SubgraphInvocation nodes (recursive).
      - Validate port types & edge connectivity.
      - Topological sort.
      - Resolve default/fallback input values.
      - Assign prompt templates.
    """

    def __init__(
        self,
        registry: Optional[WorkflowSchemaRegistry] = None,
    ):
        self.registry = registry or default_registry()

    def plan(self, composition: WorkflowComposition) -> ExecutionPlan:
        """Convert a WorkflowComposition to an ExecutionPlan."""
        # 1. Expand subgraphs
        expanded_nodes, expanded_edges = self._expand_subgraphs(
            composition.nodes, composition.edges, composition.subgraphs
        )

        # 2. Build executable node map
        exec_nodes: Dict[str, ExecutableNode] = {}
        for inst in expanded_nodes:
            node_def = self.registry.get_node_def(inst.type)
            if node_def is None:
                raise ValueError(f"Unknown node type: {inst.type}")
            en = self._to_executable(inst, node_def)
            exec_nodes[en.id] = en

        # 3. Build executable edges
        exec_edges = [self._to_exec_edge(e) for e in expanded_edges]

        # 4. Resolve port compatibility
        self._validate_ports(exec_nodes, exec_edges)

        # 5. Topological sort
        order = self._topological_sort(exec_nodes, exec_edges)

        # 6. Find unresolved inputs
        unresolved = self._find_unresolved_inputs(exec_nodes, exec_edges)

        plan = ExecutionPlan(
            workflow_id=composition.id or "unknown",
            execution_options=composition.execution_options,
            nodes=exec_nodes,
            edges=exec_edges,
            execution_order=order,
            validated=True,
            unresolved_inputs=unresolved,
        )
        return plan

    # ── Subgraph expansion ──────────────────────────────────────────────────

    def _expand_subgraphs(
        self,
        nodes: List[NodeInstance],
        edges: List[EdgeInstance],
        subgraph_map: Dict[str, Subgraph],
        _stack: Tuple[str, ...] = (),
    ) -> Tuple[List[NodeInstance], List[EdgeInstance]]:
        """Recursively expand subgraph invocations (molecules) into atomic nodes.

        Each invocation gets deep copies of the molecule's nodes and edges with
        ids prefixed by the invocation id, so one molecule can be used many
        times in a workflow. ``{{params.*}}`` in inner configs and literal
        inputs are substituted from the invocation's ``params`` over the
        molecule defaults. Molecules not supplied inline are loaded from the
        library (``backend/data/molecules``).
        """
        expanded_nodes: List[NodeInstance] = []
        outer_edges = [e.model_copy(deep=True) for e in edges]
        inner_edges_all: List[EdgeInstance] = []

        for inst in nodes:
            is_invocation = isinstance(inst, SubgraphInvocation) or inst.type == "subgraph.invoke"
            if not is_invocation:
                expanded_nodes.append(inst.model_copy(deep=True))
                continue

            sg_id = (
                getattr(inst, "subgraph_ref", "")
                or inst.config.get("subgraph_id")
                or inst.config.get("subgraph_ref")
                or inst.config.get("molecule_id")
                or ""
            )
            if not sg_id:
                raise ValueError(f"Subgraph invocation {inst.id} names no subgraph_id")
            if sg_id in _stack:
                raise ValueError(f"Subgraph {sg_id} invokes itself via {' -> '.join(_stack)}")
            sg = subgraph_map.get(sg_id) or molecule_library.get_molecule(sg_id)
            if sg is None:
                raise ValueError(f"Subgraph not found: {sg_id}")

            params = molecule_library.resolve_params(sg, inst.config.get("params") or {})
            inner_nodes_src = [
                n.model_copy(update={
                    "config": dom_engine.render_params(deepcopy(n.config), params),
                    "inputs": dom_engine.render_params(deepcopy(n.inputs), params),
                }, deep=True)
                for n in sg.nodes
            ]
            inner_nodes, inner_edges = self._expand_subgraphs(
                inner_nodes_src, [e.model_copy(deep=True) for e in sg.edges], subgraph_map, _stack + (sg_id,)
            )

            prefix = f"{inst.id}__"
            for n in inner_nodes:
                n.id = prefix + n.id
                if inst.config.get("session") and n.type == "dom.sequence":
                    n.config.setdefault("session", inst.config["session"])
            for e in inner_edges:
                e.id = prefix + e.id
                e.source_node_id = prefix + e.source_node_id
                e.target_node_id = prefix + e.target_node_id

            in_names = {bp.name for bp in sg.input_ports}
            out_names = {bp.name for bp in sg.output_ports}
            for oe in outer_edges:
                if oe.target_node_id == inst.id and oe.target_port not in in_names:
                    if len(sg.input_ports) == 1 and oe.target_port in {"input", ""}:
                        oe.target_port = sg.input_ports[0].name
                    else:
                        raise ValueError(
                            f"Edge {oe.id}: molecule {sg_id} has no input '{oe.target_port}'. "
                            f"Inputs: {sorted(in_names)}"
                        )
                if oe.source_node_id == inst.id and oe.source_port not in out_names:
                    if len(sg.output_ports) == 1 and oe.source_port in {"output", "result", ""}:
                        oe.source_port = sg.output_ports[0].name
                    else:
                        raise ValueError(
                            f"Edge {oe.id}: molecule {sg_id} has no output '{oe.source_port}'. "
                            f"Outputs: {sorted(out_names)}"
                        )
            for bp in sg.input_ports:
                for oe in outer_edges:
                    if oe.target_node_id == inst.id and oe.target_port == bp.name:
                        oe.target_node_id = prefix + bp.internal_node_id
                        oe.target_port = bp.internal_port
            for bp in sg.output_ports:
                for oe in outer_edges:
                    if oe.source_node_id == inst.id and oe.source_port == bp.name:
                        oe.source_node_id = prefix + bp.internal_node_id
                        oe.source_port = bp.internal_port
            # Literal inputs on the invocation feed the matching boundary ports
            for bp in sg.input_ports:
                if bp.name in inst.inputs:
                    for n in inner_nodes:
                        if n.id == prefix + bp.internal_node_id:
                            n.inputs.setdefault(bp.internal_port, inst.inputs[bp.name])
            expanded_nodes.extend(inner_nodes)
            inner_edges_all.extend(inner_edges)

        return expanded_nodes, inner_edges_all + outer_edges

    # ── Convert to executable ──────────────────────────────────────────────

    def _to_executable(self, inst: NodeInstance, node_def: NodeDef) -> ExecutableNode:
        # Substituted prompts (simple variable interpolation)
        sys_prompt = node_def.system_prompt_template
        usr_prompt = node_def.user_prompt_template
        if sys_prompt:
            for k, v in inst.config.items():
                sys_prompt = sys_prompt.replace(f"{{{{config.{k}}}}}", str(v))
        if usr_prompt:
            for k, v in inst.config.items():
                usr_prompt = usr_prompt.replace(f"{{{{config.{k}}}}}", str(v))
            for k, v in inst.inputs.items():
                usr_prompt = usr_prompt.replace(f"{{{{inputs.{k}}}}}", str(v))

        return ExecutableNode(
            id=inst.id,
            type=inst.type,
            label=inst.label or node_def.label,
            config=inst.config,
            inputs=dict(inst.inputs),
            metadata=inst.metadata,
            input_ports=list(node_def.input_ports),
            output_ports=list(node_def.output_ports),
            system_prompt=sys_prompt,
            user_prompt=usr_prompt,
            executor_id=node_def.executor,
            timeout_seconds=node_def.timeout_seconds,
            max_retries=int(inst.config.get("retries", 0 if node_def.executor == "dom.sequence" else node_def.max_retries)),
            retry_delay_seconds=node_def.retry_delay_seconds,
        )

    def _to_exec_edge(self, e: EdgeInstance) -> ExecutableEdge:
        return ExecutableEdge(
            id=e.id,
            source_node_id=e.source_node_id,
            source_port=e.source_port,
            target_node_id=e.target_node_id,
            target_port=e.target_port,
            mode=e.mode,
            transformer=e.transformer,
            condition_expression=e.condition_expression,
        )

    # ── Port validation ─────────────────────────────────────────────────────

    def _validate_ports(
        self,
        nodes: Dict[str, ExecutableNode],
        edges: List[ExecutableEdge],
    ) -> None:
        """Check that source ports exist on source nodes and target ports exist on targets.
        Also check basic type compatibility.
        """
        for e in edges:
            src = nodes.get(e.source_node_id)
            tgt = nodes.get(e.target_node_id)
            if not src:
                raise ValueError(f"Edge {e.id}: source node {e.source_node_id} not found")
            if not tgt:
                raise ValueError(f"Edge {e.id}: target node {e.target_node_id} not found")

            # Check source port exists
            src_port_names = {p.name for p in src.output_ports}
            if src_port_names and e.source_port not in src_port_names:
                if not any(p.dynamic_outputs for p in [self.registry.get_node_def(src.type)] if p):
                    raise ValueError(
                        f"Edge {e.id}: source port '{e.source_port}' not in outputs of "
                        f"node {src.id} ({src.type}). Available: {src_port_names}"
                    )

            # Check target port exists
            tgt_port_names = {p.name for p in tgt.input_ports}
            if tgt_port_names and e.target_port not in tgt_port_names:
                node_def = self.registry.get_node_def(tgt.type)
                if not (node_def and node_def.dynamic_inputs):
                    raise ValueError(
                        f"Edge {e.id}: target port '{e.target_port}' not in inputs of "
                        f"node {tgt.id} ({tgt.type}). Available: {tgt_port_names}"
                    )

    # ── Topological sort ────────────────────────────────────────────────────

    def _topological_sort(
        self,
        nodes: Dict[str, ExecutableNode],
        edges: List[ExecutableEdge],
    ) -> List[str]:
        """Kahn's algorithm — returns execution order or raises on cycle."""
        graph = defaultdict(list)
        indegree: Dict[str, int] = {nid: 0 for nid in nodes}

        for e in edges:
            graph[e.source_node_id].append(e.target_node_id)
            indegree[e.target_node_id] += 1

        queue = deque([nid for nid, deg in indegree.items() if deg == 0])
        order = []

        while queue:
            nid = queue.popleft()
            order.append(nid)
            for nb in graph[nid]:
                indegree[nb] -= 1
                if indegree[nb] == 0:
                    queue.append(nb)

        if len(order) != len(nodes):
            cycled = set(nodes.keys()) - set(order)
            raise ValueError(f"Workflow contains cycles involving nodes: {cycled}")

        return order

    # ── Unresolved inputs ──────────────────────────────────────────────────

    def _find_unresolved_inputs(
        self,
        nodes: Dict[str, ExecutableNode],
        edges: List[ExecutableEdge],
    ) -> Dict[str, List[str]]:
        """Find input ports that are not fed by any edge."""
        fed_ports: Dict[str, Set[str]] = defaultdict(set)
        for e in edges:
            fed_ports[e.target_node_id].add(e.target_port)

        unresolved: Dict[str, List[str]] = {}
        for nid, node in nodes.items():
            required_ports = {p.name for p in node.input_ports if p.required}
            missing = required_ports - fed_ports[nid]
            # Remove ports that have a literal value in node.inputs
            missing -= set(node.inputs.keys())
            if missing:
                unresolved[nid] = list(missing)
        return unresolved


# ╔══════════════════════════════════════════════════════════════════════════════╗
# ║  WORKFLOW EXECUTOR                                                          ║
# ╚══════════════════════════════════════════════════════════════════════════════╝


class WorkflowExecutor:
    """
    Executes a resolved ExecutionPlan step by step.

    - Calls the appropriate executor for each node.
    - Routes data through edges per their mode (direct/transform/route/merge/fork).
    - Tracks results per node.
    - Emits events for SSE / WebSocket streaming.
    """

    def __init__(
        self,
        executor_registry: Optional[ExecutorRegistry] = None,
        transformer_registry: Optional[TransformerRegistry] = None,
    ):
        self.executors = executor_registry or EXECUTOR_REGISTRY
        self.transformers = transformer_registry or TRANSFORMER_REGISTRY
        self.event_callbacks: List[Callable[[str, Dict[str, Any]], None]] = []

    def on_event(self, cb: Callable[[str, Dict[str, Any]], None]):
        self.event_callbacks.append(cb)

    def _emit(self, event_type: str, data: Dict[str, Any]):
        for cb in self.event_callbacks:
            try:
                cb(event_type, data)
            except Exception as e:
                logger.error(f"Event callback error: {e}")

    async def execute(
        self,
        plan: ExecutionPlan,
        global_context: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """
        Execute the plan. Returns a result dict with:
          - success: bool
          - execution_id: str
          - execution_time: float
          - execution_order: list[node_id]
          - node_results: dict[node_id][port_name] = value
          - node_timings: dict[node_id] -> wall-clock duration in milliseconds
          - node_types: dict[node_id] -> node type string
          - error: optional str
        """
        start_time = time.time()
        execution_id = f"exec_{uuid.uuid4().hex[:12]}"
        node_outputs: Dict[str, Dict[str, Any]] = {}
        node_exec_times: Dict[str, float] = {}
        node_types: Dict[str, str] = {}

        ctx = {
            "execution_id": execution_id,
            "workflow_id": plan.workflow_id,
            **(global_context or {}),
        }
        # Saved workflow options, overridden by the options of this run
        ctx["execution_options"] = {
            **dict(plan.execution_options),
            **dict((global_context or {}).get("execution_options") or {}),
        }
        run_mode = _dom_mode(ctx)
        ctx["execution_options"]["mode"] = run_mode
        owns_sessions = "browser_sessions" not in ctx
        if owns_sessions:
            supplied_page = ctx.get("page")
            factory = (lambda _s, _c: supplied_page) if supplied_page is not None else None
            ctx["browser_sessions"] = dom_engine.BrowserSessionPool(page_factory=factory)

        stop_on_failure = plan.execution_options.get("stop_on_failure", True)

        self._emit("workflow.started", {"execution_id": execution_id,
                   "workflow_id": plan.workflow_id, "node_count": len(plan.execution_order)})

        try:
            for node_id in plan.execution_order:
                node = plan.nodes[node_id]
                node_start = time.time()

                self._emit("node.started", {"node_id": node_id, "node_type": node.type,
                           "execution_id": execution_id})

                # Gather inputs from upstream edges
                inputs = await self._gather_inputs(node_id, plan, node_outputs)

                # Execute the node
                outputs = await self._execute_node(node, inputs, ctx)

                elapsed = time.time() - node_start
                node_outputs[node_id] = outputs
                node_exec_times[node_id] = elapsed
                node_types[node_id] = node.type

                self._emit("node.finished", {
                    "node_id": node_id,
                    "node_type": node.type,
                    "success": not outputs.get("error"),
                    "status": "blocked" if outputs.get("blocked") else ("failed" if outputs.get("error") else "done"),
                    "error": outputs.get("error"),
                    "execution_time_ms": round(elapsed * 1000),
                    "output_keys": list(outputs.keys()),
                    "execution_id": execution_id,
                })

                # Check for error
                if outputs.get("error") and stop_on_failure:
                    raise RuntimeError(f"Node {node_id} ({node.type}) failed: {outputs['error']}")

            total_time = time.time() - start_time
            self._emit("workflow.finished", {
                "execution_id": execution_id,
                "success": True,
                "execution_time_ms": round(total_time * 1000),
            })

            return {
                "success": True,
                "mode": run_mode,
                "execution_id": execution_id,
                "execution_time": round(total_time, 3),
                "execution_order": list(plan.execution_order),
                "node_results": node_outputs,
                "node_exec_times": node_exec_times,
                "node_timings": {k: v * 1000.0 for k, v in node_exec_times.items()},
                "node_types": dict(node_types),
                "error": None,
            }

        except Exception as e:
            total_time = time.time() - start_time
            logger.error(f"Workflow execution failed: {e}")
            self._emit("workflow.finished", {
                "execution_id": execution_id,
                "success": False,
                "execution_time_ms": round(total_time * 1000),
                "error": str(e),
            })
            return {
                "success": False,
                "mode": run_mode,
                "execution_id": execution_id,
                "execution_time": round(total_time, 3),
                "execution_order": list(plan.execution_order),
                "node_results": node_outputs,
                "node_exec_times": node_exec_times,
                "node_timings": {},
                "node_types": dict(node_types),
                "error": str(e),
            }
        finally:
            if owns_sessions:
                await ctx["browser_sessions"].close()

    async def _gather_inputs(
        self,
        node_id: str,
        plan: ExecutionPlan,
        node_outputs: Dict[str, Dict[str, Any]],
    ) -> Dict[str, Any]:
        """Collect data from all upstream edges for a node."""
        inputs: Dict[str, Any] = {}

        for edge in plan.edges:
            if edge.target_node_id != node_id:
                continue
            src_outputs = node_outputs.get(edge.source_node_id, {})
            value = src_outputs.get(edge.source_port)
            if value is None:
                # Try to get a default or the first available output
                for v in src_outputs.values():
                    value = v
                    break

            # Apply transformer
            if edge.transformer and value is not None:
                value = self.transformers.apply(edge.transformer, value)

            if edge.mode == EdgeMode.MERGE:
                # Accumulate merge values
                if edge.target_port not in inputs:
                    inputs[edge.target_port] = []
                if value is not None:
                    inputs[edge.target_port].append(value)
            elif edge.mode == EdgeMode.FORK:
                for p in plan.nodes[node_id].input_ports:
                    inputs[p.name] = value
            else:
                inputs[edge.target_port] = value

        # Merge any literal inputs from the node definition
        for k, v in plan.nodes[node_id].inputs.items():
            if k not in inputs or inputs[k] is None:
                inputs[k] = v

        return inputs

    async def _execute_node(
        self,
        node: ExecutableNode,
        inputs: Dict[str, Any],
        context: Dict[str, Any],
    ) -> Dict[str, Any]:
        """Execute a single node via its registered executor."""
        executor_fn = self.executors.get(node.executor_id)
        if executor_fn is None:
            return {"error": f"No executor registered for '{node.executor_id}' "
                             f"(node {node.id}, type {node.type})"}

        # Apply retry logic
        last_error = None
        for attempt in range(1, node.max_retries + 2):
            try:
                result = await executor_fn(node, inputs, context)
                if isinstance(result, dict):
                    return result
                return {"output": result}
            except Exception as e:
                last_error = str(e)
                logger.warning(f"Node {node.id} attempt {attempt}/{node.max_retries + 1} failed: {e}")
                if attempt <= node.max_retries:
                    await asyncio.sleep(node.retry_delay_seconds * (2 ** (attempt - 1)))
                else:
                    return {"error": last_error}


# ╔══════════════════════════════════════════════════════════════════════════════╗
# ║  FACADE: legacy_workflow_adapter  &  convert_and_execute                     ║
# ╚══════════════════════════════════════════════════════════════════════════════╝


def legacy_workflow_to_composition(wf: Workflow) -> WorkflowComposition:
    """Convert a legacy Workflow model (from the API) to a WorkflowComposition."""
    node_instances = []
    normalized_types: Dict[str, str] = {}
    for n in wf.nodes:
        normalized_type, config, literal_inputs = _normalize_legacy_node(n)
        normalized_types[n.id] = normalized_type
        ni = NodeInstance(
            id=n.id,
            type=normalized_type,
            label=n.name,
            description=n.description or "",
            config=config,
            inputs=literal_inputs,
            metadata={"status": n.status, "retries": n.retries, "timeout": n.timeout},
        )
        node_instances.append(ni)

    edge_instances = []
    node_order = [n.id for n in wf.nodes]
    for e in wf.edges:
        edge_extra = getattr(e, "model_extra", None) or {}
        source = e.source or e.from_ or edge_extra.get("from_") or edge_extra.get("from") or ""
        target = e.target or e.to or edge_extra.get("to") or ""
        if not source and target:
            source = _infer_previous_node_id(node_order, target)
        meta = e.meta or {}
        source_handle = (meta.get("source_port") or getattr(e, "sourceHandle", None)
                         or edge_extra.get("sourceHandle") or edge_extra.get("source_port"))
        target_handle = (meta.get("target_port") or getattr(e, "targetHandle", None)
                         or edge_extra.get("targetHandle") or edge_extra.get("target_port"))
        ei = EdgeInstance(
            id=e.id,
            source_node_id=source,
            source_port=source_handle or _default_source_port(normalized_types.get(source, "")),
            target_node_id=target,
            target_port=target_handle or _default_target_port(normalized_types.get(target, "")),
            label=e.label or "",
            metadata=e.meta or {},
        )
        edge_instances.append(ei)

    extra = getattr(wf, "model_extra", None) or {}
    raw_subgraphs = getattr(wf, "subgraphs", None) or extra.get("subgraphs") or {}
    if isinstance(raw_subgraphs, list):
        raw_subgraphs = {sg.get("id"): sg for sg in raw_subgraphs if isinstance(sg, dict)}
    subgraphs = {
        sg_id: sg if isinstance(sg, Subgraph) else Subgraph.model_validate(sg)
        for sg_id, sg in raw_subgraphs.items()
        if sg_id
    }
    execution_options = {"stop_on_failure": True, **(getattr(wf, "execution_options", None) or extra.get("execution_options") or {})}
    return WorkflowComposition(
        id=wf.id,
        name=wf.name,
        description=wf.description or "",
        nodes=node_instances,
        edges=edge_instances,
        subgraphs=subgraphs,
        execution_options=execution_options,
    )


def _infer_previous_node_id(node_order: List[str], target: str) -> str:
    try:
        index = node_order.index(target)
    except ValueError:
        return ""
    if index <= 0:
        return ""
    return node_order[index - 1]


def _normalize_legacy_node(n: LegacyNode) -> Tuple[str, Dict[str, Any], Dict[str, Any]]:
    raw_inputs = dict(n.inputs or {})
    extra = getattr(n, "model_extra", None) or {}
    raw_config = dict(raw_inputs.get("config", {}))
    for key, value in raw_inputs.items():
        if key != "config":
            raw_config.setdefault(key, value)
    for key, value in extra.items():
        if key == "data" and isinstance(value, dict):
            for data_key, data_value in value.items():
                raw_config.setdefault(data_key, data_value)
            continue
        if key not in {
            "id", "name", "type", "description", "inputs", "outputs", "next",
            "retries", "timeout", "retry_delay", "tags", "created_at",
            "updated_at", "status", "execution_time", "error_message",
        }:
            raw_config.setdefault(key, value)

    node_type = _normalize_node_type(n.type, raw_config)
    config = _normalize_node_config(node_type, raw_config)
    literal_inputs = _literal_inputs_for_type(node_type, raw_config)
    return node_type, config, literal_inputs


def _normalize_node_type(node_type: str, config: Dict[str, Any]) -> str:
    if node_type == "dataSource":
        source_type = str(config.get("source_type", "mock")).lower()
        if source_type in {"mock", "inline", "literal"}:
            return "data_source.inline"
        if source_type in {"url", "api", "web"}:
            return "data_source.web"
        if source_type in {"youtube", "youtube_transcript"}:
            return "data_source.youtube"
    if node_type == "provider":
        provider_type = config.get("provider_type")
        if provider_type == "gemini_deep_research":
            return "dom.gemini.deep_research"
        if provider_type in {"perplexity", "perplexity_pro_search"}:
            return "dom.perplexity.pro_search"
        return "llm.chat"
    if node_type in {"prompt", "ai_prompt"}:
        return "llm.chat"
    if node_type in {"transform", "filter"}:
        return "transform.markdown"
    if node_type == "condition":
        return "logic.condition"
    if node_type == "export":
        return "export.file"
    if node_type in {"aggregate"}:
        return "transform.aggregate"
    if node_type in {"join"}:
        return "transform.join"
    if node_type in {"union"}:
        return "transform.union"
    if node_type in {"consolidate"}:
        return "transform.consolidate"
    if node_type in {"delay"}:
        return "control.delay"
    if node_type in {"wait"}:
        return "control.wait"
    if node_type in {"dk://templates/code/string-extract/youtube-ids", "code.string_extract.youtube_ids"}:
        return "code.youtube_id_extract"
    if node_type in {"dom_action", "domAction", "DomAction", "dom", "dom_sequence"}:
        return "dom.sequence"
    if node_type in {"molecule", "subgraph", "subgraphInvoke", "subgraph_invoke"}:
        return "subgraph.invoke"
    if node_type in {"dk://templates/dom/gemini/deep-research", "dom.gemini.deep-research"}:
        return "dom.gemini.deep_research"
    if node_type in {"dk://templates/dom/perplexity/pro-search", "dom.perplexity.pro-search"}:
        return "dom.perplexity.pro_search"
    return node_type


def _normalize_node_config(node_type: str, config: Dict[str, Any]) -> Dict[str, Any]:
    if node_type == "data_source.inline":
        return {"value": config.get("mock_data", config.get("value", config.get("input", "")))}
    if node_type == "data_source.web":
        return {
            "url": config.get("url", ""),
            "method": config.get("method", "GET"),
            "headers": config.get("headers", {}),
            "timeout_ms": config.get("timeout_ms", config.get("timeout", 30000)),
        }
    if node_type == "data_source.youtube":
        return {
            "language": config.get("language", "en"),
            "include_timestamps": config.get("include_timestamps", True),
        }
    if node_type == "transform.markdown":
        transform_type = config.get("operation", config.get("transform_type", "clean"))
        operation_map = {
            "text_clean": "clean",
            "markdown": "clean",
            "json_transform": "wrap_in_template",
        }
        return {
            "operation": operation_map.get(transform_type, transform_type),
            "template": config.get("template", config.get("replacement", "{content}")),
        }
    if node_type == "logic.condition":
        return {"condition": config.get("condition", config.get("expr", ""))}
    if node_type == "export.file":
        return {
            "format": config.get("format", "json"),
            "directory": config.get("directory", config.get("output_dir", "data/outputs")),
            "path_key": config.get("path_key", config.get("filename", "output")),
        }
    if node_type in DOM_ALIAS_TYPES:
        base = _alias_molecule_config(node_type, config.get("params") or {}) or {}
        out = _dom_passthrough(config)
        out["dom_action_sequence"] = config.get("dom_action_sequence") or base.get("dom_action_sequence", [])
        for key, value in base.items():
            if key != "dom_action_sequence" and value not in (None, ""):
                out.setdefault(key, value)
        if node_type == "dom.gemini.deep_research":
            out.update({"provider": "gemini", "mode": config.get("research_depth", config.get("mode", "balanced"))})
            out.setdefault("timeout_ms", config.get("timeout", 600000))
        else:
            out.update({"provider": "perplexity", "focus": config.get("focus", "web")})
            out.setdefault("timeout_ms", config.get("timeout", 300000))
        return out
    if node_type == "dom.sequence":
        out = _dom_passthrough(config)
        seq = config.get("dom_action_sequence") or config.get("sequence") or config.get("steps")
        if not seq and isinstance(config.get("actions"), list) and config["actions"]:
            # Older editor dialog: [{selector, actionType, value, delay, timingOverride}]
            seq = [dom_engine.normalize_step(a) for a in config["actions"] if isinstance(a, dict)]
            url = config.get("url") or config.get("target_url")
            if url and not any(step.get("action") == "goto" for step in seq):
                seq.insert(0, {"action": "goto", "target": url})
        if not seq and (config.get("action") or config.get("selector") or config.get("selector_key")):
            # Single-action node (Chrome extension recorder, older templates)
            single = dom_engine.normalize_step({k: config[k] for k in (
                "action", "selector", "selector_key", "target", "value", "value_source",
                "fallback_targets", "fallback_selectors", "key", "files", "save_as",
            ) if k in config})
            seq = []
            url = config.get("url") or config.get("target_url")
            if single.get("action") == "goto":
                single.setdefault("target", url or config.get("value", ""))
            elif url:
                seq.append({"action": "goto", "target": url})
            seq.append(single)
        out["dom_action_sequence"] = [dom_engine.normalize_step(step) for step in (seq or [])]
        return out
    if node_type == "llm.chat":
        provider_type = str(config.get("provider_type", config.get("provider", "gemini")))
        provider_map = {
            "gemini_deep_research": "gemini",
            "gemini_canvas": "gemini",
        }
        return {
            "provider": provider_map.get(provider_type, provider_type),
            "model": config.get("model", "gemini-2.0-flash"),
            "temperature": config.get("temperature", 0.7),
            "max_tokens": config.get("max_tokens", 4096),
        }
    if node_type == "code.youtube_id_extract":
        return {"extract_all": config.get("extract_all", True)}
    return dict(config)


DOM_PASSTHROUGH_KEYS = (
    "session", "auth_profile", "headless", "storage_state_path", "user_data_dir",
    "browser_timeout_ms", "user_agent", "viewport", "params", "retries",
    "dom_action_delay_ms", "ignore_dom_blockers",
)


def _dom_passthrough(config: Dict[str, Any]) -> Dict[str, Any]:
    out = {k: config[k] for k in DOM_PASSTHROUGH_KEYS if config.get(k) not in (None, "")}
    timeout = config.get("timeout_ms", config.get("timeout"))
    if timeout is not None:
        out["timeout_ms"] = timeout
    return out


def _literal_inputs_for_type(node_type: str, config: Dict[str, Any]) -> Dict[str, Any]:
    if node_type == "data_source.inline":
        return {}
    if node_type == "data_source.web":
        return {k: v for k, v in {"url": config.get("url"), "headers": config.get("headers")}.items() if v is not None}
    if node_type == "data_source.youtube":
        return {k: v for k, v in {"url": config.get("url", config.get("input"))}.items() if v}
    if node_type in {"dom.gemini.deep_research", "dom.perplexity.pro_search"}:
        return {k: v for k, v in {"query": config.get("query", config.get("input"))}.items() if v}
    if node_type == "llm.chat":
        return {
            k: v for k, v in {
                "system_prompt": config.get("system_prompt", config.get("system_message")),
                "user_prompt": config.get("user_prompt", config.get("prompt", config.get("input"))),
                "messages": config.get("messages"),
            }.items() if v is not None
        }
    if node_type == "code.youtube_id_extract":
        return {"input": config.get("input", "")}
    if node_type == "export.file":
        return {k: v for k, v in {"filename": config.get("filename", config.get("path_key"))}.items() if v}
    return {
        k: v for k, v in {
            "input": config.get("input"),
            "data": config.get("data"),
            "filename": config.get("filename"),
        }.items() if v is not None
    }


def _default_source_port(node_type: str) -> str:
    if node_type == "dom.sequence":
        return "result"
    if node_type == "llm.chat":
        return "response"
    if node_type == "data_source.web":
        return "data"
    if node_type == "data_source.youtube":
        return "transcript"
    if node_type == "dom.gemini.deep_research":
        return "result"
    if node_type == "code.youtube_id_extract":
        return "ids"
    return "output"


def _default_target_port(node_type: str) -> str:
    if node_type == "export.file":
        return "data"
    if node_type == "llm.chat":
        return "user_prompt"
    if node_type == "dom.gemini.deep_research":
        return "query"
    if node_type == "data_source.youtube":
        return "url"
    return "input"


async def convert_and_execute(
    workflow: Workflow,
    global_context: Optional[Dict[str, Any]] = None,
    planner: Optional[WorkflowPlanner] = None,
    executor: Optional[WorkflowExecutor] = None,
) -> Dict[str, Any]:
    """High-level entry point: convert a legacy Workflow, plan it, execute it.

    Returns the execution result dict.
    """
    planner = planner or WorkflowPlanner()
    executor = executor or WorkflowExecutor()
    composition = legacy_workflow_to_composition(workflow)
    plan = planner.plan(composition)
    result = await executor.execute(plan, global_context)
    return result


class DAGExecutor:
    """Compatibility facade for older code paths.

    The schema-driven WorkflowPlanner/WorkflowExecutor are the canonical engine.
    Older modules import DAGExecutor and call execute_workflow(), so keep that
    surface pointed at the same implementation.
    """

    def __init__(
        self,
        planner: Optional[WorkflowPlanner] = None,
        executor: Optional[WorkflowExecutor] = None,
    ):
        self.planner = planner or WorkflowPlanner()
        self.executor = executor or WorkflowExecutor()
        self.node_classes = {
            "dataSource": DataSourceNode,
            "transform": TransformNode,
            "filter": FilterNode,
            "dom_action": DomActionNode,
            "provider": ProviderNode,
            "condition": ConditionNode,
            "export": ExportNode,
            "prompt": PromptNode,
            "aggregate": AggregateNode,
            "join": JoinNode,
            "union": UnionNode,
        }

    def add_event_callback(self, cb: Callable[[str, Dict[str, Any]], None]):
        self.executor.on_event(cb)

    def remove_event_callback(self, cb: Callable[[str, Dict[str, Any]], None]):
        if cb in self.executor.event_callbacks:
            self.executor.event_callbacks.remove(cb)

    def _emit_event(self, event_type: str, event_data: Dict[str, Any]):
        self.executor._emit(event_type, event_data)

    async def execute_workflow(
        self,
        workflow: Workflow,
        context: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        return await convert_and_execute(
            workflow,
            global_context=context or {},
            planner=self.planner,
            executor=self.executor,
        )

    def _build_nodes(self, workflow: Workflow) -> List[NodeInstance]:
        return legacy_workflow_to_composition(workflow).nodes

    def _analyze_data_flow(self, workflow: Workflow) -> List[DataFlowConnection]:
        composition = legacy_workflow_to_composition(workflow)
        return [
            DataFlowConnection(e.source_node_id, e.target_node_id, e.source_port, e.target_port)
            for e in composition.edges
        ]

    def _validate_and_order_workflow(self, workflow: Workflow) -> ExecutionPlan:
        return self.planner.plan(legacy_workflow_to_composition(workflow))

    async def _execute_with_data_flow(self, workflow: Workflow, context: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        return await self.execute_workflow(workflow, context)

    def _prepare_node_inputs(self, node_id: str, data: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        return data or {}

    def _prepare_execution_context(self, context: Optional[Dict[str, Any]] = None) -> WorkflowExecutionContext:
        context = context or {}
        return WorkflowExecutionContext(
            execution_id=context.get("execution_id", ""),
            workflow_id=context.get("workflow_id", ""),
            global_inputs=context,
        )

    def _update_downstream_data_flow(self, *args, **kwargs) -> None:
        return None

    def _handle_node_failure(self, node_id: str, error: str) -> ExecutionResult:
        return ExecutionResult(node_id=node_id, success=False, error=error)

    def _prepare_execution_results(self, result: Dict[str, Any]) -> Dict[str, Any]:
        return result


# ╔══════════════════════════════════════════════════════════════════════════════╗
# ║  MODULE-LEVEL SINGLETON                                                     ║
# ╚══════════════════════════════════════════════════════════════════════════════╝

_default_planner: Optional[WorkflowPlanner] = None
_default_executor: Optional[WorkflowExecutor] = None


EXECUTOR_REGISTRY = ExecutorRegistry()
"""Singleton — needs to be created after all executor funcs are defined."""


def get_planner() -> WorkflowPlanner:
    global _default_planner
    if _default_planner is None:
        _default_planner = WorkflowPlanner()
    return _default_planner


def get_executor() -> WorkflowExecutor:
    global _default_executor
    if _default_executor is None:
        _default_executor = WorkflowExecutor()
    return _default_executor

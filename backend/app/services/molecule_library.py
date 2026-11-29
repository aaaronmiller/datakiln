"""
Molecule library: reusable, parameterized subgraphs stored as JSON.

A molecule is a ``Subgraph`` (see ``app.models.workflow_schema``) saved in
``backend/data/molecules/<id>.json``. Workflows reference one with a
``subgraph.invoke`` node whose config names ``subgraph_id`` (or
``subgraph_ref``) and supplies ``params``. The planner expands it at plan
time, so the executor only ever sees atomic nodes.

Site knowledge (URLs, selectors, waits) lives in these files, never in code.
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.models.workflow_schema import Subgraph

MOLECULE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.\-]{0,127}$")


def molecules_dir() -> Path:
    default = Path(__file__).resolve().parents[2] / "data" / "molecules"
    return Path(os.environ.get("DATAKILN_MOLECULES_DIR", default))


def _path_for(molecule_id: str) -> Path:
    if not MOLECULE_ID_RE.fullmatch(molecule_id or ""):
        raise ValueError(f"invalid molecule id: {molecule_id!r}")
    return molecules_dir() / f"{molecule_id}.json"


def list_molecules() -> List[Subgraph]:
    directory = molecules_dir()
    if not directory.is_dir():
        return []
    out: List[Subgraph] = []
    for path in sorted(directory.glob("*.json")):
        try:
            out.append(Subgraph.model_validate(json.loads(path.read_text(encoding="utf-8"))))
        except Exception:
            continue
    return out


def get_molecule(molecule_id: str) -> Optional[Subgraph]:
    try:
        path = _path_for(molecule_id)
    except ValueError:
        return None
    if not path.is_file():
        return None
    return Subgraph.model_validate(json.loads(path.read_text(encoding="utf-8")))


def save_molecule(molecule: Subgraph) -> Subgraph:
    path = _path_for(molecule.id)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(molecule.model_dump(mode="json"), indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)
    return molecule


def delete_molecule(molecule_id: str) -> bool:
    path = _path_for(molecule_id)
    if path.is_file():
        path.unlink()
        return True
    return False


def find_by_alias(node_type: str) -> Optional[Subgraph]:
    """Return the molecule that declares ``node_type`` as an alias, if any."""
    for molecule in list_molecules():
        if node_type in (molecule.aliases or []):
            return molecule
    return None


def resolve_params(molecule: Subgraph, supplied: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Merge supplied params over defaults; raise on a missing required param."""
    supplied = dict(supplied or {})
    resolved: Dict[str, Any] = {}
    for param in molecule.params:
        if param.name in supplied:
            resolved[param.name] = supplied.pop(param.name)
        elif param.default is not None:
            resolved[param.name] = param.default
        elif param.required:
            raise ValueError(f"molecule '{molecule.id}' needs param '{param.name}'")
    unknown = sorted(supplied)
    if unknown:
        raise ValueError(f"molecule '{molecule.id}' has no params named {', '.join(unknown)}")
    return resolved

"""
Molecule library API.

Molecules are reusable, parameterized subgraphs (``Subgraph`` JSON) stored in
``backend/data/molecules``. The editor lists them in its palette and saves a
selection of nodes as a new molecule.
"""

from typing import Any, Dict, List

from fastapi import APIRouter, HTTPException

from app.models.workflow_schema import Subgraph
from app.services import molecule_library

router = APIRouter()


def _summary(molecule: Subgraph) -> Dict[str, Any]:
    return {
        "id": molecule.id,
        "label": molecule.label or molecule.id,
        "description": molecule.description,
        "version": molecule.version,
        "tags": molecule.tags,
        "params": [p.model_dump(mode="json") for p in molecule.params],
        "input_ports": [p.name for p in molecule.input_ports],
        "output_ports": [p.name for p in molecule.output_ports],
    }


@router.get("/molecules")
async def list_molecules() -> List[Dict[str, Any]]:
    return [_summary(m) for m in molecule_library.list_molecules()]


@router.get("/molecules/{molecule_id}")
async def get_molecule(molecule_id: str) -> Dict[str, Any]:
    molecule = molecule_library.get_molecule(molecule_id)
    if molecule is None:
        raise HTTPException(status_code=404, detail=f"molecule not found: {molecule_id}")
    return molecule.model_dump(mode="json")


@router.put("/molecules/{molecule_id}")
async def put_molecule(molecule_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
    body = {**body, "id": molecule_id}
    try:
        molecule = Subgraph.model_validate(body)
        from dag_executor import WorkflowPlanner
        from app.models.workflow_schema import WorkflowComposition, SubgraphInvocation

        # Plan a throwaway invocation so a broken molecule is refused at save time.
        defaults = {p.name: p.default if p.default is not None else "" for p in molecule.params}
        probe = WorkflowComposition(
            id="molecule-check",
            nodes=[SubgraphInvocation(id="probe", type="subgraph.invoke", subgraph_ref=molecule.id,
                                      config={"params": defaults})],
            subgraphs={molecule.id: molecule},
        )
        WorkflowPlanner().plan(probe)
        molecule_library.save_molecule(molecule)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return _summary(molecule)


@router.delete("/molecules/{molecule_id}")
async def delete_molecule(molecule_id: str) -> Dict[str, Any]:
    try:
        deleted = molecule_library.delete_molecule(molecule_id)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if not deleted:
        raise HTTPException(status_code=404, detail=f"molecule not found: {molecule_id}")
    return {"deleted": molecule_id}

from typing import Dict, List, Optional, Any, Tuple
from datetime import datetime
import uuid
import logging
import asyncio
import json
import re
import sys
from pathlib import Path

# Add backend to path for imports
backend_path = Path(__file__).parent.parent.parent
sys.path.insert(0, str(backend_path))

from dag_executor import DAGExecutor, convert_and_execute, get_planner, get_executor, legacy_workflow_to_composition
try:
    from backend.dom_selectors import default_registry
except ImportError:
    try:
        from ...dom_selectors import default_registry
    except ImportError:
        # Fallback
        default_registry = None

from providers import ProviderManager, GeminiDeepResearchProvider, PerplexityProvider
from ..models.workflow import Workflow, Run, Result
from .query_optimizer import QueryOptimizer, OptimizationLevel, get_query_optimizer
from .artifact_service import ArtifactService, get_artifact_service
from ..utils.schema_validator import workflow_schema_validator

logger = logging.getLogger(__name__)

class WorkflowService:
    """
    Service for managing and executing workflows.
    """

    def __init__(self):
        # Durable run store (JSON file, survives restarts — SQLite is next)
        self.runs: Dict[str, Run] = {}
        self.results: Dict[str, Result] = {}
        self._runs_file = Path(__file__).parent.parent.parent / "data" / "runs.json"
        try:
            if self._runs_file.exists():
                data = json.loads(self._runs_file.read_text())
                for rid, rdict in data.get("runs", {}).items():
                    try:
                        self.runs[rid] = Run(**rdict)
                    except Exception:
                        pass
                for rid, rdict in data.get("results", {}).items():
                    try:
                        self.results[rid] = Result(**rdict)
                    except Exception:
                        pass
                if self.runs:
                    logger.info(f"Loaded {len(self.runs)} durable runs from {self._runs_file}")
        except Exception as e:
            logger.warning(f"Failed to load durable runs: {e}")
        self.event_queues: Dict[str, asyncio.Queue] = {}  # For SSE streaming
        self.selectors_registry = default_registry
        self.dag_executor = DAGExecutor()

        # Initialize provider manager
        self.provider_manager = ProviderManager()
        # Register providers (without API keys for now - they can be configured per request)
        try:
            self.provider_manager.register_provider("gemini", GeminiDeepResearchProvider())
        except Exception as e:
            logger.warning(f"Failed to register Gemini provider: {e}")

        try:
            self.provider_manager.register_provider("perplexity", PerplexityProvider())
        except Exception as e:
            logger.warning(f"Failed to register Perplexity provider: {e}")

        # Initialize query optimizer
        self.query_optimizer = get_query_optimizer()

        # Initialize artifact service
        self.artifact_service = get_artifact_service()

    async def execute_workflow(
        self,
        workflow: Workflow,
        execution_options: Optional[Dict[str, Any]] = None,
        validate_workflow: bool = True,
        enable_optimization: bool = True,
        optimization_level: OptimizationLevel = OptimizationLevel.STANDARD,
        run_id: Optional[str] = None,
    ) -> Tuple[str, Dict[str, Any]]:
        """
        Executes a workflow with enhanced monitoring and optional optimization, returns run ID and execution summary.

        Args:
            workflow: The workflow to execute.
            execution_options: Optional execution options (query, parameters, etc.)
            validate_workflow: Whether to validate workflow before execution
            enable_optimization: Whether to apply query optimization
            optimization_level: Level of optimization to apply

        Returns:
            Tuple of (run_id, execution_summary)
        """
        run_id = run_id or str(uuid.uuid4())

        # Validate workflow if requested
        if validate_workflow:
            validation_result = self._validate_workflow(workflow)
            if not validation_result["valid"]:
                raise ValueError(f"Workflow validation failed: {validation_result['errors']}")

        # Create run record
        run = Run(
            id=run_id,
            workflow_id=getattr(workflow, 'id', 'unknown'),
            status="running",
            started_at=datetime.now(),
            execution_options=execution_options or {}
        )
        self.runs[run_id] = run
        # Persist runs for 24-7 durability (best-effort)
        try:
            self._runs_file.parent.mkdir(parents=True, exist_ok=True)
            out = {"runs": {k: v.model_dump(mode="json") for k, v in self.runs.items()}, "results": {k: v.model_dump(mode="json") for k, v in self.results.items()}}
            self._runs_file.write_text(json.dumps(out, indent=2))
        except Exception as e:
            logger.warning(f"Failed to persist runs: {e}")

        # Set up event queue for SSE streaming
        event_queue = self.event_queues.get(run_id) or asyncio.Queue()
        self.event_queues[run_id] = event_queue

        # Add event callback to DAG executor
        def event_callback(event_type: str, event_data: Dict[str, Any]):
            """Callback to handle execution events for SSE streaming"""
            try:
                # Put event in queue for SSE consumers
                asyncio.create_task(event_queue.put({
                    "event": event_type,
                    "data": event_data,
                    "timestamp": datetime.now().isoformat()
                }))
            except Exception as e:
                logger.error(f"Error in event callback: {e}")

        execution_summary = {
            "run_id": run_id,
            "workflow_id": getattr(workflow, 'id', 'unknown'),
            "status": "running",
            "started_at": run.started_at.isoformat(),
            "optimization_applied": False
        }

        optimization_plan = None

        try:
            logger.info(f"Starting workflow execution: {run_id}")

            # Convert workflow to dict for optimization
            workflow_dict = self._workflow_to_dict(workflow)

            # Apply query optimization if enabled
            if enable_optimization and self._has_side_effect_nodes(workflow):
                # Dead-code elimination and reordering are only safe for pure
                # data graphs; a browser step, file export or model call must run.
                logger.info("Skipping query optimization: workflow has side-effecting nodes")
            elif enable_optimization:
                try:
                    logger.info(f"Applying query optimization (level: {optimization_level.value})")
                    optimization_plan = await self.query_optimizer.optimize_query_graph(
                        query_graph=workflow_dict,
                        optimization_level=optimization_level,
                        schema=None,  # Could be passed in execution_options
                        business_rules=None,  # Could be passed in execution_options
                        enable_caching=True
                    )

                    if optimization_plan.validation_results['valid']:
                        # Use optimized workflow if available
                        if optimization_plan.optimized_graph != optimization_plan.original_graph:
                            workflow = self._dict_to_workflow(optimization_plan.optimized_graph)
                            execution_summary["optimization_applied"] = True
                            execution_summary["optimization_rules"] = optimization_plan.optimization_applied
                            logger.info(f"Applied optimization rules: {optimization_plan.optimization_applied}")
                        else:
                            logger.info("Optimization completed but no changes applied")
                    else:
                        logger.warning(f"Query optimization validation failed: {optimization_plan.validation_results['errors']}")
                        # Continue with original workflow

                except Exception as e:
                    logger.warning(f"Query optimization failed, continuing with original workflow: {str(e)}")
                    # Continue with original workflow if optimization fails

            # Prepare execution context with enhanced monitoring
            context = self._prepare_execution_context(execution_options or {})
            self.dag_executor.add_event_callback(event_callback)

            # Execute workflow using schema-driven DAG executor
            try:
                execution_result = await self.dag_executor.execute_workflow(workflow, context)
            finally:
                self.dag_executor.remove_event_callback(event_callback)
            node_results = execution_result.get("node_results") or execution_result.get("results") or {}
            node_results = self._normalize_node_result_errors(node_results)
            self._emit_legacy_node_finished_events(execution_result, node_results)

            # Store execution result as artifact
            execution_artifact_id = self.artifact_service.store_artifact(
                run_id=run_id,
                artifact_name="execution_result.json",
                content=execution_result,
                content_type="application/json",
                metadata={"type": "execution_result", "workflow_id": getattr(workflow, 'id', 'unknown')}
            )
            node_artifacts = self._store_node_output_artifacts(run_id, node_results, execution_result)

            # Create artifact index
            artifact_index = self.artifact_service.create_artifact_index(run_id)

            # Store results with artifact index
            result_data = {
                "execution_result": execution_result,
                "artifact_index": artifact_index,
                "artifacts": [
                    {
                        "id": execution_artifact_id,
                        "name": "execution_result.json",
                        "download_url": self.artifact_service.get_artifact_download_url(execution_artifact_id)
                    }
                ] + node_artifacts
            }

            result = Result(
                id=str(uuid.uuid4()),
                run_id=run_id,
                workflow_id=getattr(workflow, 'id', 'unknown'),
                data=result_data
            )
            self.results[result.id] = result

            # Update run with detailed results
            run.status = "completed" if execution_result.get("success", False) else "failed"
            run.completed_at = datetime.now()
            run.execution_order = execution_result.get("execution_order", [])
            run.node_results = node_results
            run.node_timings = execution_result.get("node_timings", {})
            run.node_types = execution_result.get("node_types", {})
            run.execution_time = execution_result.get("execution_time", 0)

            # Update execution summary
            execution_summary.update({
                "status": run.status,
                "completed_at": run.completed_at.isoformat(),
                "execution_time": run.execution_time,
                "success": execution_result.get("success", False),
                "mode": execution_result.get("mode"),
                "error": execution_result.get("error"),
                "execution_id": execution_result.get("execution_id"),
                "node_count": len(run.node_results),
                "node_results": run.node_results,
                "successful_nodes": sum(1 for r in run.node_results.values() if "error" not in r or not r.get("error")),
                "failed_nodes": sum(1 for r in run.node_results.values() if r.get("error")),
                "optimization_plan": optimization_plan.to_dict() if optimization_plan else None
            })

            logger.info(f"Workflow execution completed: {run_id} - {run.status}")

            # Send final execution summary event
            asyncio.create_task(event_queue.put({
                "event": "executionCompleted",
                "data": execution_summary,
                "timestamp": datetime.now().isoformat()
            }))

        except Exception as e:
            error_msg = f"Workflow execution failed: {str(e)}"
            logger.error(f"{error_msg} (run_id: {run_id})")

            run.status = "failed"
            run.completed_at = datetime.now()
            run.error = str(e)

            execution_summary.update({
                "status": "failed",
                "completed_at": run.completed_at.isoformat(),
                "error": str(e)
            })

            # Send execution failed event
            asyncio.create_task(event_queue.put({
                "event": "executionFailed",
                "data": {"error": str(e), "run_id": run_id},
                "timestamp": datetime.now().isoformat()
            }))

        # Persist final run state for durability
        try:
            self._runs_file.parent.mkdir(parents=True, exist_ok=True)
            out = {"runs": {k: v.model_dump(mode="json") for k, v in self.runs.items()}, "results": {k: v.model_dump(mode="json") for k, v in self.results.items()}}
            self._runs_file.write_text(__import__("json").dumps(out, indent=2))
        except Exception as e:
            import logging as _log
            _log.getLogger(__name__).warning(f"Failed to persist final runs: {e}")

        finally:
            # Clean up event queue after a delay to allow SSE consumers to get final events
            async def cleanup_queue():
                await asyncio.sleep(5)  # Give SSE consumers time to get final events
                self.cleanup_event_queue(run_id)

            asyncio.create_task(cleanup_queue())

        # Legacy method for backward compatibility
        async def execute_workflow_legacy(self, workflow: Workflow, execution_options: Optional[Dict[str, Any]] = None) -> str:
            """Legacy method that returns only run_id"""
            run_id, _ = await self.execute_workflow(workflow, execution_options)
            return run_id

        # Assign legacy method
        self.execute_workflow_legacy = execute_workflow_legacy.__get__(self, WorkflowService)

        return (run_id, execution_summary)

    def _store_node_output_artifacts(
        self,
        run_id: str,
        node_results: Dict[str, Any],
        execution_result: Dict[str, Any],
    ) -> List[Dict[str, Any]]:
        artifacts = []
        for node_id, result in node_results.items():
            if not isinstance(result, dict) or result.get("error"):
                continue
            path_value = result.get("path")
            if not path_value:
                continue
            path = Path(path_value)
            if not path.is_absolute():
                path = Path.cwd() / path
            if not path.exists() or not path.is_file():
                continue

            content = path.read_text()
            artifact_name = f"nodes/{node_id}/{path.name}"
            artifact_id = self.artifact_service.store_artifact(
                run_id=run_id,
                artifact_name=artifact_name,
                content=content,
                content_type=self._content_type_for_path(path),
                metadata={
                    "type": "node_output",
                    "node_id": node_id,
                    "source_path": str(path),
                    "workflow_id": execution_result.get("workflow_id"),
                    "execution_id": execution_result.get("execution_id"),
                    "format": result.get("format"),
                },
            )
            artifacts.append({
                "id": artifact_id,
                "name": artifact_name,
                "download_url": self.artifact_service.get_artifact_download_url(artifact_id),
            })
        return artifacts

    def _content_type_for_path(self, path: Path) -> str:
        suffix = path.suffix.lower()
        if suffix == ".md":
            return "text/markdown"
        if suffix == ".json":
            return "application/json"
        if suffix in {".yaml", ".yml"}:
            return "application/x-yaml"
        if suffix == ".csv":
            return "text/csv"
        return "text/plain"

    def _normalize_node_result_errors(self, node_results: Dict[str, Any]) -> Dict[str, Any]:
        for result in node_results.values():
            if not isinstance(result, dict):
                continue
            error = result.get("error")
            if isinstance(error, str):
                match = re.search(r"failure of upstream node ([\w.-]+)", error)
                if match:
                    result["error"] = f"upstream node {match.group(1)} failed"
        return node_results

    def _emit_legacy_node_finished_events(
        self,
        execution_result: Dict[str, Any],
        node_results: Dict[str, Any],
    ) -> None:
        execution_id = execution_result.get("execution_id")
        for node_id, result in node_results.items():
            if not isinstance(result, dict):
                continue
            self.dag_executor._emit_event("nodeStarted", {
                "node_id": node_id,
                "execution_id": execution_id,
            })
            self.dag_executor._emit_event("nodeFinished", {
                "node_id": node_id,
                "execution_id": execution_id,
                "success": not bool(result.get("error")) and result.get("success", True) is not False,
                "execution_time": result.get("execution_time"),
                "error": result.get("error"),
            })

    async def get_execution_status(self, run_id: str) -> Optional[Dict[str, Any]]:
        """Get detailed execution status for a run"""
        run = self.get_run(run_id)
        if not run:
            return None

        results = self.get_results_for_run(run_id)

        return {
            "run_id": run.id,
            "workflow_id": run.workflow_id,
            "status": run.status,
            "started_at": run.started_at.isoformat() if run.started_at else None,
            "completed_at": run.completed_at.isoformat() if run.completed_at else None,
            "execution_time": run.execution_time,
            "execution_order": run.execution_order,
            "node_results": run.node_results,
            "error": run.error,
            "execution_options": run.execution_options,
            "result_count": len(results),
            "results": [result.data for result in results]
        }

    async def cancel_execution(self, run_id: str) -> bool:
        """Cancel a running execution (future enhancement)"""
        run = self.get_run(run_id)
        if not run or run.status not in ["running", "pending"]:
            return False

        # For now, just mark as cancelled
        # In the future, this would signal the DAG executor to stop
        run.status = "cancelled"
        run.completed_at = datetime.now()
        run.error = "Execution cancelled by user"

        logger.info(f"Execution cancelled: {run_id}")
        return True

    def get_workflow_stats(self) -> Dict[str, Any]:
        """Get workflow execution statistics"""
        total_runs = len(self.runs)
        completed_runs = sum(1 for run in self.runs.values() if run.status == "completed")
        failed_runs = sum(1 for run in self.runs.values() if run.status == "failed")
        running_runs = sum(1 for run in self.runs.values() if run.status == "running")

        total_execution_time = sum(run.execution_time or 0 for run in self.runs.values() if run.execution_time)

        return {
            "total_runs": total_runs,
            "completed_runs": completed_runs,
            "failed_runs": failed_runs,
            "running_runs": running_runs,
            "success_rate": completed_runs / total_runs if total_runs > 0 else 0,
            "average_execution_time": total_execution_time / completed_runs if completed_runs > 0 else 0,
            "total_results": len(self.results)
        }

    def _get_supported_versions_for_node_type(self, node_type: str) -> List[str]:
        """Get supported versions for a node type"""
        # For now, all node types support version "1.0"
        # In the future, this could be more sophisticated with version ranges
        return ["1.0"]

    def _validate_workflow(self, workflow: Workflow) -> Dict[str, Any]:
        """Validate workflow structure and requirements"""
        errors = []
        warnings = []

        # Convert workflow to dict for schema validation
        workflow_dict = self._workflow_to_dict(workflow)

        # Validate against JSON schema
        schema_validation = workflow_schema_validator.validate_workflow(workflow_dict)
        warnings.extend(schema_validation['errors'])
        warnings.extend(schema_validation['warnings'])

        # Additional structural validation
        if not hasattr(workflow, 'nodes') or not workflow.nodes:
            errors.append("Workflow must have at least one node")
        else:
            try:
                normalized_workflow = legacy_workflow_to_composition(workflow)
            except Exception as e:
                errors.append(f"Workflow cannot be normalized: {e}")
                normalized_workflow = None
            # Validate node types and versions
            supported_types = get_planner().registry.node_defs.keys()
            nodes_to_validate = normalized_workflow.nodes if normalized_workflow else workflow.nodes
            for node in nodes_to_validate:
                if node.type not in supported_types:
                    errors.append(f"Unsupported node type: {node.type}")
                else:
                    # Validate node version
                    supported_versions = self._get_supported_versions_for_node_type(node.type)
                    node_version = getattr(node, 'version', '1.0')
                    if node_version not in supported_versions:
                        errors.append(f"Unsupported version '{node_version}' for node type '{node.type}'. Supported versions: {supported_versions}")

        # Check for edges if nodes exist
        if hasattr(workflow, 'edges') and workflow.edges:
            node_ids = {node.id for node in workflow.nodes}
            node_order = [node.id for node in workflow.nodes]
            for edge in workflow.edges:
                edge_extra = getattr(edge, "model_extra", None) or {}
                source = edge.source or edge.from_ or edge_extra.get("from_") or edge_extra.get("from")
                target = edge.target or edge.to or edge_extra.get("to")
                if not source and target in node_ids:
                    target_index = node_order.index(target)
                    source = node_order[target_index - 1] if target_index > 0 else None
                if source not in node_ids:
                    errors.append(f"Edge references non-existent source node: {source}")
                if target not in node_ids:
                    errors.append(f"Edge references non-existent target node: {target}")

        return {
            "valid": len(errors) == 0,
            "errors": errors,
            "warnings": warnings
        }

    SIDE_EFFECT_NODE_PREFIXES = ("dom", "export", "provider", "prompt", "llm", "subgraph", "molecule")

    def _has_side_effect_nodes(self, workflow: Workflow) -> bool:
        for node in workflow.nodes:
            node_type = str(node.type or "")
            if node_type.startswith(self.SIDE_EFFECT_NODE_PREFIXES) or node_type.startswith("dk://templates/dom"):
                return True
        return False

    def _prepare_execution_context(self, execution_options: Dict[str, Any]) -> Dict[str, Any]:
        """Prepare execution context with all necessary services and options"""
        return {
            "selectors_registry": self.selectors_registry,
            "provider_manager": self.provider_manager,
            "execution_options": execution_options,
            "timestamp": datetime.now().isoformat(),
            # TODO: Add caching layer for performance
            # TODO: Add monitoring and metrics collection
        }

    def get_run(self, run_id: str) -> Optional[Run]:
        """
        Gets a run by ID.

        Args:
            run_id: The run ID to check.

        Returns:
            The Run object if found, None otherwise.
        """
        return self.runs.get(run_id)

    def get_result(self, result_id: str) -> Optional[Result]:
        """
        Gets a result by ID.

        Args:
            result_id: The result ID to check.

        Returns:
            The Result object if found, None otherwise.
        """
        return self.results.get(result_id)

    def get_results_for_run(self, run_id: str) -> List[Result]:
        """
        Gets all results for a run.

        Args:
            run_id: The run ID.

        Returns:
            List of Result objects for the run.
        """
        return [result for result in self.results.values() if result.run_id == run_id]

    def get_event_queue(self, run_id: str) -> Optional[asyncio.Queue]:
        """
        Gets the event queue for a run (for SSE streaming).

        Args:
            run_id: The run ID.

        Returns:
            The asyncio.Queue for the run, or None if not found.
        """
        return self.event_queues.get(run_id)

    def cleanup_event_queue(self, run_id: str):
        """
        Cleans up the event queue for a completed run.

        Args:
            run_id: The run ID.
        """
        if run_id in self.event_queues:
            del self.event_queues[run_id]

    def _workflow_to_dict(self, workflow: Workflow) -> Dict[str, Any]:
        """Convert Workflow object to dictionary for optimization."""
        workflow_dict = {
            'id': getattr(workflow, 'id', None),
            'name': getattr(workflow, 'name', None),
            'description': getattr(workflow, 'description', None),
            'nodes': [],
            'edges': []
        }

        # Convert nodes
        if hasattr(workflow, 'nodes'):
            for node in workflow.nodes:
                node_dict = {
                    'id': node.id,
                    'type': getattr(node, 'type', None),
                    'data': getattr(node, 'data', {}) or {}
                }
                workflow_dict['nodes'].append(node_dict)

        # Convert edges
        if hasattr(workflow, 'edges'):
            for edge in workflow.edges:
                edge_dict = {
                    'id': getattr(edge, 'id', None),
                    'source': getattr(edge, 'from_', None),
                    'target': getattr(edge, 'to', None),
                    'sourceHandle': getattr(edge, 'source_handle', None),
                    'targetHandle': getattr(edge, 'target_handle', None)
                }
                workflow_dict['edges'].append(edge_dict)

        return workflow_dict

    def _dict_to_workflow(self, workflow_dict: Dict[str, Any]) -> Workflow:
        """Convert dictionary back to Workflow object."""
        from ..models.workflow import Node, Edge

        nodes = []
        for node_data in workflow_dict.get('nodes', []):
            node = Node(
                id=node_data['id'],
                type=node_data.get('type'),
                data=node_data.get('data', {}),
                created_at=datetime.now().isoformat(),
                updated_at=datetime.now().isoformat()
            )
            nodes.append(node)

        edges = []
        for edge_data in workflow_dict.get('edges', []):
            edge = Edge(
                id=edge_data.get('id', f"{edge_data.get('source')}_{edge_data.get('target')}"),
                from_=edge_data.get('source'),
                to=edge_data.get('target'),
                meta={
                    'sourceHandle': edge_data.get('sourceHandle'),
                    'targetHandle': edge_data.get('targetHandle')
                }
            )
            edges.append(edge)

        return Workflow(
            id=workflow_dict.get('id'),
            name=workflow_dict.get('name'),
            description=workflow_dict.get('description'),
            nodes=nodes,
            edges=edges
        )

    async def optimize_workflow(
        self,
        workflow: Workflow,
        optimization_level: OptimizationLevel = OptimizationLevel.STANDARD,
        schema: Optional[Dict[str, Any]] = None,
        business_rules: Optional[List[Dict[str, Any]]] = None
    ) -> Dict[str, Any]:
        """Optimize a workflow using the query optimizer."""
        try:
            workflow_dict = self._workflow_to_dict(workflow)

            optimization_result = await self.query_optimizer.optimize_query_graph(
                query_graph=workflow_dict,
                optimization_level=optimization_level,
                schema=schema,
                business_rules=business_rules,
                enable_caching=True
            )

            # Convert back to Workflow object if optimized
            if optimization_result.optimized_graph != optimization_result.original_graph:
                optimized_workflow = self._dict_to_workflow(optimization_result.optimized_graph)
                optimization_result.optimized_workflow = optimized_workflow

            return optimization_result.to_dict()

        except Exception as e:
            logger.error(f"Workflow optimization failed: {str(e)}")
            return {
                "success": False,
                "error": str(e),
                "original_workflow": workflow
            }

    async def validate_workflow_graph(
        self,
        workflow: Workflow,
        schema: Optional[Dict[str, Any]] = None,
        business_rules: Optional[List[Dict[str, Any]]] = None
    ) -> Dict[str, Any]:
        """Validate a workflow graph."""
        try:
            workflow_dict = self._workflow_to_dict(workflow)

            validation_result = self.query_optimizer.validate_query_graph(
                query_graph=workflow_dict,
                schema=schema,
                business_rules=business_rules
            )

            return validation_result

        except Exception as e:
            logger.error(f"Workflow validation failed: {str(e)}")
            return {
                "valid": False,
                "errors": [str(e)],
                "warnings": []
            }

    async def analyze_workflow_performance(
        self,
        run_id: str
    ) -> Dict[str, Any]:
        """Analyze performance of a completed workflow execution."""
        try:
            run = self.get_run(run_id)
            if not run or run.status != "completed":
                return {"error": "Run not found or not completed"}

            results = self.get_results_for_run(run_id)
            if not results:
                return {"error": "No results found for run"}

            # Get the execution result
            execution_result = results[0].data if results else {}

            # Profile the execution
            profile = await self.query_optimizer.profile_execution(
                execution_results=execution_result,
                execution_time=run.execution_time or 0
            )

            return profile

        except Exception as e:
            logger.error(f"Performance analysis failed: {str(e)}")
            return {"error": str(e)}

    def get_optimization_stats(self) -> Dict[str, Any]:
        """Get optimization statistics."""
        return {
            "cache_stats": self.query_optimizer.get_cache_stats(),
            "performance_trends": self.query_optimizer.get_performance_trends(hours=24),
            "workflow_stats": self.get_workflow_stats()
        }

    # TODO: Implement durable store for runs and results
    # TODO: Implement cursor-paged results retrieval

_workflow_service: Optional[WorkflowService] = None


# Dependency injection provider
def get_workflow_service() -> WorkflowService:
    """
    Dependency injection provider for WorkflowService.
    """
    global _workflow_service
    if _workflow_service is None:
        _workflow_service = WorkflowService()
    return _workflow_service

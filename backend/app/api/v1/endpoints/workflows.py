from fastapi import APIRouter, HTTPException, Depends, BackgroundTasks, Query, Body
from typing import Dict, Any, Optional, List
from datetime import datetime
from ....services.workflow_service import WorkflowService, get_workflow_service
from ....services.workflow_persistence_service import get_workflow_persistence_service
from ....models.workflow import Workflow, Run, Result
from ..schemas.workflow import (
    WorkflowExecutionRequest,
    WorkflowExecutionResponse,
    WorkflowStatusResponse,
    WorkflowResultResponse,
    WorkflowValidationRequest,
    WorkflowValidationResponse,
    WorkflowOptimizationRequest,
    WorkflowOptimizationResponse,
    WorkflowStatsResponse,
    ExecutionCancelRequest,
    ExecutionCancelResponse
)
from sse_starlette.sse import EventSourceResponse
import asyncio
import logging
import subprocess
import json
import os
import uuid
from pathlib import Path
from ....utils.security import safe_resolve_path, validate_youtube_url

logger = logging.getLogger(__name__)

router = APIRouter()

@router.post("/workflows", response_model=Workflow)
def create_workflow(
    workflow: Workflow,
    persistence_service = Depends(get_workflow_persistence_service)
):
    """
    Creates a new research workflow with persistence.
    """
    try:
        # Auto-generate ID if not provided
        if not workflow.id:
            workflow.id = str(uuid.uuid4())

        workflow_id = persistence_service.save_workflow(workflow)

        workflow_id = persistence_service.save_workflow(workflow)
        saved_workflow = persistence_service.load_workflow(workflow_id)
        if not saved_workflow:
            raise HTTPException(status_code=500, detail="Failed to retrieve saved workflow")
        return saved_workflow
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Failed to create workflow: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to create workflow: {str(e)}")

@router.get("/workflows")
def get_all_workflows(
    category: Optional[str] = Query(None),
    tags: Optional[List[str]] = Query(None),
    author: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    persistence_service = Depends(get_workflow_persistence_service)
):
    """
    Retrieves a list of all research workflows with optional filtering.
    """
    try:
        filters = {}
        if category:
            filters['category'] = category
        if tags:
            filters['tags'] = tags
        if author:
            filters['author'] = author
        if search:
            filters['search'] = search

        return persistence_service.list_workflows(filters)
    except Exception as e:
        logger.error(f"Failed to get workflows: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to get workflows: {str(e)}")


@router.get("/workflows/{workflow_id}/schedule")
def get_workflow_schedule(workflow_id: str, persistence_service = Depends(get_workflow_persistence_service)):
    wf = persistence_service.load_workflow(workflow_id)
    if not wf:
        raise HTTPException(status_code=404, detail="Workflow not found")
    extra = getattr(wf, "__pydantic_extra__", None) or {}
    return {
        "workflow_id": workflow_id,
        "schedule_interval_seconds": getattr(wf, "schedule_interval_seconds", None) or extra.get("schedule_interval_seconds"),
        "schedule_enabled": getattr(wf, "schedule_enabled", False) or bool(extra.get("schedule_enabled")),
        "last_scheduled_at": getattr(wf, "last_scheduled_at", None) or extra.get("last_scheduled_at"),
    }

@router.put("/workflows/{workflow_id}/schedule")
def set_workflow_schedule(workflow_id: str, body: Dict[str, Any], persistence_service = Depends(get_workflow_persistence_service)):
    wf = persistence_service.load_workflow(workflow_id)
    if not wf:
        raise HTTPException(status_code=404, detail="Workflow not found")
    interval = body.get("schedule_interval_seconds")
    enabled = body.get("schedule_enabled", False)
    if interval is not None:
        try:
            interval = int(interval)
            if interval < 10:
                raise ValueError("interval must be >=10s")
        except Exception as e:
            raise HTTPException(status_code=400, detail=str(e))
        wf.schedule_interval_seconds = interval
    else:
        wf.schedule_interval_seconds = None
    wf.schedule_enabled = bool(enabled)
    persistence_service.save_workflow(wf)
    return {
        "workflow_id": workflow_id,
        "schedule_interval_seconds": wf.schedule_interval_seconds,
        "schedule_enabled": wf.schedule_enabled,
        "last_scheduled_at": wf.last_scheduled_at,
    }

@router.get("/workflows/stats", response_model=WorkflowStatsResponse)
def get_workflow_stats(
    workflow_service: WorkflowService = Depends(get_workflow_service)
) -> WorkflowStatsResponse:
    """
    Get workflow execution statistics.
    """
    stats = workflow_service.get_workflow_stats()
    return WorkflowStatsResponse(**stats)

@router.get("/workflows/{workflow_id}", response_model=Workflow)
def get_workflow_by_id(
    workflow_id: str,
    persistence_service = Depends(get_workflow_persistence_service)
):
    """
    Retrieves a single research workflow by its ID.
    """
    workflow = persistence_service.load_workflow(workflow_id)
    if not workflow:
        raise HTTPException(status_code=404, detail="Workflow not found")
    return workflow

@router.put("/workflows/{workflow_id}", response_model=Workflow)
def update_workflow(
    workflow_id: str,
    updated_workflow: Workflow,
    persistence_service = Depends(get_workflow_persistence_service)
):
    """
    Updates an existing research workflow.
    """
    # Ensure the workflow ID matches the URL parameter
    updated_workflow.id = workflow_id

    # Increment version if metadata exists
    if updated_workflow.metadata:
        updated_workflow.metadata.version += 1
        updated_workflow.metadata.updatedAt = datetime.now().isoformat()

    try:
        persistence_service.save_workflow(updated_workflow)
        saved_workflow = persistence_service.load_workflow(workflow_id)
        if not saved_workflow:
            raise HTTPException(status_code=500, detail="Failed to retrieve updated workflow")
        return saved_workflow
    except Exception as e:
        logger.error(f"Failed to update workflow {workflow_id}: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to update workflow: {str(e)}")

@router.delete("/workflows/{workflow_id}")
def delete_workflow(
    workflow_id: str,
    persistence_service = Depends(get_workflow_persistence_service)
):
    """
    Deletes a research workflow.
    """
    success = persistence_service.delete_workflow(workflow_id)
    if not success:
        raise HTTPException(status_code=404, detail="Workflow not found")
    return {"message": "Workflow deleted successfully"}

@router.post("/workflows/{workflow_id}/versions", response_model=Workflow)
def create_workflow_version(
    workflow_id: str,
    new_name: Optional[str] = None,
    persistence_service = Depends(get_workflow_persistence_service)
):
    """
    Creates a new version of a workflow.
    """
    new_workflow_id = persistence_service.create_version(workflow_id, new_name)
    if not new_workflow_id:
        raise HTTPException(status_code=404, detail="Original workflow not found")

    new_workflow = persistence_service.load_workflow(new_workflow_id)
    if not new_workflow:
        raise HTTPException(status_code=500, detail="Failed to create workflow version")
    return new_workflow

@router.get("/workflows/{workflow_id}/versions")
def get_workflow_versions(
    workflow_id: str,
    persistence_service = Depends(get_workflow_persistence_service)
):
    """
    Gets all versions of a workflow.
    """
    versions = persistence_service.get_workflow_versions(workflow_id)
    return {"versions": versions}

@router.get("/workflows/{workflow_id}/export")
def export_workflow(
    workflow_id: str,
    persistence_service = Depends(get_workflow_persistence_service)
):
    """
    Exports a workflow as JSON.
    """
    json_data = persistence_service.export_workflow(workflow_id)
    if not json_data:
        raise HTTPException(status_code=404, detail="Workflow not found")

    return {
        "workflow_id": workflow_id,
        "data": json_data
    }

@router.post("/workflows/import", response_model=Workflow)
def import_workflow(
    json_data: str,
    persistence_service = Depends(get_workflow_persistence_service)
):
    """
    Imports a workflow from JSON data.
    """
    workflow_id = persistence_service.import_workflow(json_data)
    if not workflow_id:
        raise HTTPException(status_code=400, detail="Invalid workflow data")

    workflow = persistence_service.load_workflow(workflow_id)
    if not workflow:
        raise HTTPException(status_code=500, detail="Failed to import workflow")
    return workflow

@router.patch("/workflows/{workflow_id}/metadata")
def update_workflow_metadata(
    workflow_id: str,
    metadata: Dict[str, Any],
    persistence_service = Depends(get_workflow_persistence_service)
):
    """
    Updates workflow metadata without changing the workflow structure.
    """
    success = persistence_service.update_workflow_metadata(workflow_id, metadata)
    if not success:
        raise HTTPException(status_code=404, detail="Workflow not found")
    return {"message": "Metadata updated successfully"}

_BACKGROUND_RUNS: set = set()


@router.post("/workflows/execute", response_model=WorkflowExecutionResponse)
async def execute_workflow(
    request: WorkflowExecutionRequest,
    background_tasks: BackgroundTasks,
    workflow_service: WorkflowService = Depends(get_workflow_service)
) -> WorkflowExecutionResponse:
    """
    Execute a workflow with enhanced monitoring and error handling.

    - Validates workflow structure before execution
    - Applies optional query optimization
    - Provides detailed execution tracking and status monitoring
    - Returns comprehensive execution summary
    """
    try:
        logger.info(f"Received workflow execution request for workflow: {request.workflow.get('id', 'unknown')}")

        # Convert request workflow dict to Workflow model
        workflow = Workflow(**request.workflow)

        # Map optimization level string to enum
        from ....services.query_optimizer import OptimizationLevel
        optimization_level_map = {
            "standard": OptimizationLevel.STANDARD,
            "aggressive": OptimizationLevel.AGGRESSIVE,
            "basic": OptimizationLevel.BASIC,
        }
        optimization_level = optimization_level_map.get(request.optimization_level, OptimizationLevel.STANDARD)

        options = dict(request.execution_options or {})
        if options.get("background"):
            # Return at once; progress streams on /runs/{run_id}/stream.
            run_id = str(uuid.uuid4())
            workflow_service.event_queues[run_id] = asyncio.Queue()
            task = asyncio.create_task(workflow_service.execute_workflow(
                workflow=workflow,
                execution_options=options,
                validate_workflow=request.validate_workflow,
                enable_optimization=request.enable_optimization,
                optimization_level=optimization_level,
                run_id=run_id,
            ))
            _BACKGROUND_RUNS.add(task)
            task.add_done_callback(_BACKGROUND_RUNS.discard)
            return WorkflowExecutionResponse(
                run_id=run_id,
                workflow_id=workflow.id or "unknown",
                status="running",
                started_at=datetime.now().isoformat(),
                execution_summary={"run_id": run_id, "status": "running", "mode": options.get("mode", "dry_run")},
            )

        # Execute workflow with enhanced options
        run_id, execution_summary = await workflow_service.execute_workflow(
            workflow=workflow,
            execution_options=options,
            validate_workflow=request.validate_workflow,
            enable_optimization=request.enable_optimization,
            optimization_level=optimization_level
        )

        logger.info(f"Workflow execution started successfully: run_id={run_id}")

        return WorkflowExecutionResponse(
            run_id=run_id,
            workflow_id=execution_summary.get("workflow_id"),
            status=execution_summary.get("status", "running"),
            started_at=execution_summary.get("started_at", ""),
            execution_summary=execution_summary
        )

    except ValueError as e:
        logger.error(f"Workflow validation failed: {str(e)}")
        raise HTTPException(status_code=400, detail=f"Workflow validation failed: {str(e)}")
    except Exception as e:
        logger.error(f"Workflow execution failed: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Workflow execution failed: {str(e)}")

def _sse(event: str, data: Any) -> Dict[str, str]:
    """One server-sent event with a JSON body the browser can JSON.parse."""
    return {"event": event, "data": json.dumps(data, default=str)}


TERMINAL_RUN_EVENTS = {"executionCompleted", "executionFailed"}


@router.get("/runs/{run_id}/stream")
async def stream_run_updates(
    run_id: str,
    workflow_service: WorkflowService = Depends(get_workflow_service)
):
    """
    Streams real-time updates for a workflow run using Server-Sent Events.

    Each event's data is JSON. The stream ends after executionCompleted or
    executionFailed.
    """
    async def event_generator():
        event_queue = workflow_service.get_event_queue(run_id)
        if not event_queue:
            # Run already finished, or not started yet: poll its stored status.
            run = workflow_service.get_run(run_id)
            if not run:
                yield _sse("error", {"message": "Run not found", "run_id": run_id})
                return
            yield _sse("runStatus", run.dict())
            while True:
                run = workflow_service.get_run(run_id)
                if run is None or run.status in ["completed", "failed"]:
                    status = run.status if run else "failed"
                    yield _sse("executionCompleted" if status == "completed" else "executionFailed",
                               {"status": status, "run_id": run_id})
                    break
                await asyncio.sleep(1)
            return

        try:
            while True:
                try:
                    event = await asyncio.wait_for(event_queue.get(), timeout=30.0)
                except asyncio.TimeoutError:
                    yield _sse("heartbeat", {"timestamp": datetime.now().isoformat()})
                    continue
                if isinstance(event, dict) and "event" in event:
                    name = str(event["event"])
                    payload = event.get("data")
                    if isinstance(payload, dict) and "timestamp" in event:
                        payload = {**payload, "timestamp": event["timestamp"]}
                else:
                    name, payload = "message", event
                yield _sse(name, payload)
                if name in TERMINAL_RUN_EVENTS:
                    break
        except Exception as e:
            logger.error(f"Error in SSE stream for run {run_id}: {e}")
            yield _sse("error", {"message": str(e), "run_id": run_id})

    return EventSourceResponse(event_generator())

@router.get("/results/{result_id}", response_model=WorkflowResultResponse)
def get_result(
    result_id: str,
    workflow_service: WorkflowService = Depends(get_workflow_service)
) -> WorkflowResultResponse:
    """
    Retrieves a workflow execution result by ID.
    """
    result = workflow_service.get_result(result_id)
    if not result:
        raise HTTPException(status_code=404, detail="Result not found")

    return WorkflowResultResponse(
        id=result.id,
        run_id=result.run_id,
        workflow_id=result.workflow_id,
        data=result.data,
        created_at=result.created_at.isoformat()
    )

@router.get("/runs/{run_id}/status", response_model=WorkflowStatusResponse)
async def get_run_status(
    run_id: str,
    workflow_service: WorkflowService = Depends(get_workflow_service)
) -> WorkflowStatusResponse:
    """
    Get detailed status information for a workflow run.
    """
    status_info = await workflow_service.get_execution_status(run_id)
    if not status_info:
        raise HTTPException(status_code=404, detail="Run not found")

    return WorkflowStatusResponse(**status_info)

@router.post("/runs/{run_id}/cancel", response_model=ExecutionCancelResponse)
async def cancel_run(
    run_id: str,
    workflow_service: WorkflowService = Depends(get_workflow_service)
) -> ExecutionCancelResponse:
    """
    Cancel a running workflow execution.
    """
    success = await workflow_service.cancel_execution(run_id)

    if success:
        logger.info(f"Successfully cancelled execution: {run_id}")
        return ExecutionCancelResponse(
            success=True,
            run_id=run_id,
            message="Execution cancelled successfully"
        )
    else:
        logger.warning(f"Failed to cancel execution: {run_id}")
        return ExecutionCancelResponse(
            success=False,
            run_id=run_id,
            message="Execution could not be cancelled (not found or not running)"
        )

@router.post("/workflows/validate", response_model=WorkflowValidationResponse)
async def validate_workflow_endpoint(
    request: WorkflowValidationRequest,
    workflow_service: WorkflowService = Depends(get_workflow_service)
) -> WorkflowValidationResponse:
    """
    Validate a workflow structure and configuration.
    """
    try:
        # Convert dict to Workflow model for validation
        workflow = Workflow(**request.workflow)
        validation_result = await workflow_service.validate_workflow_graph(workflow)

        return WorkflowValidationResponse(
            valid=validation_result.get("valid", False),
            errors=validation_result.get("errors", []),
            warnings=validation_result.get("warnings", []),
            timestamp=datetime.now().isoformat()
        )
    except Exception as e:
        logger.error(f"Workflow validation error: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Validation error: {str(e)}")

@router.post("/workflows/optimize", response_model=WorkflowOptimizationResponse)
async def optimize_workflow_endpoint(
    request: WorkflowOptimizationRequest,
    workflow_service: WorkflowService = Depends(get_workflow_service)
) -> WorkflowOptimizationResponse:
    """
    Optimize a workflow for better performance.
    """
    try:
        # Convert dict to Workflow model
        workflow = Workflow(**request.workflow)

        # Map optimization level
        from ..services.query_optimizer import OptimizationLevel
        optimization_level_map = {
            "standard": OptimizationLevel.STANDARD,
            "aggressive": OptimizationLevel.AGGRESSIVE,
            "basic": OptimizationLevel.BASIC,
        }
        optimization_level = optimization_level_map.get(request.optimization_level, OptimizationLevel.STANDARD)

        optimization_result = await workflow_service.optimize_workflow(
            workflow=workflow,
            optimization_level=optimization_level,
            schema=request.schema,
            business_rules=request.business_rules
        )

        return WorkflowOptimizationResponse(
            success="error" not in optimization_result,
            optimized_workflow=optimization_result.get("optimized_workflow"),
            optimization_applied=optimization_result.get("optimization_applied", []),
            validation_results=optimization_result.get("validation_results", {}),
            performance_improvements=optimization_result.get("performance_improvements", []),
            error=optimization_result.get("error")
        )
    except Exception as e:
        logger.error(f"Workflow optimization error: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Optimization error: {str(e)}")

@router.post("/youtube/transcript")
async def process_youtube_transcript(url: str = Body(..., embed=False)) -> Dict[str, Any]:
    """
    Process YouTube video transcript.
    """
    try:
        url = validate_youtube_url(url)
        # Get the project root directory
        project_root = Path(__file__).parent.parent.parent.parent.parent
        script_path = project_root / "scripts" / "youtube_transcript.py"

        if not script_path.exists():
            raise HTTPException(status_code=500, detail="Transcript processing script not found")

        # Run the transcript processing script
        result = subprocess.run(
            ["python3", str(script_path), url],
            capture_output=True,
            text=True,
            cwd=str(project_root),
            timeout=60  # 60 second timeout
        )

        if result.returncode != 0:
            logger.error(f"Transcript processing failed: {result.stderr}")
            raise HTTPException(status_code=500, detail=f"Transcript processing failed: {result.stderr}")

        # Parse the output to find the saved file
        output_lines = result.stdout.strip().split('\n')
        transcript_file = None
        analysis_file = None

        for line in output_lines:
            if line.startswith("Transcript saved to:"):
                transcript_file = line.split(":", 1)[1].strip()
            elif line.startswith("Analysis saved to:"):
                analysis_file = line.split(":", 1)[1].strip()

        if not transcript_file:
            raise HTTPException(status_code=500, detail="Failed to generate transcript file")

        # Read the transcript data
        transcript_path = safe_resolve_path(transcript_file, project_root)
        with open(transcript_path, 'r', encoding='utf-8') as f:
            transcript_data = json.load(f)

        # Read analysis data if available
        analysis_data = None
        if analysis_file and os.path.exists(analysis_file):
            analysis_path = safe_resolve_path(analysis_file, project_root)
            with open(analysis_path, 'r', encoding='utf-8') as f:
                analysis_data = json.load(f)

        return {
            "success": True,
            "video_id": transcript_data["metadata"]["video_id"],
            "transcript": transcript_data["transcript"],
            "word_count": transcript_data["metadata"]["word_count"],
            "analysis": analysis_data,
            "files": {
                "transcript": transcript_file,
                "analysis": analysis_file
            }
        }

    except subprocess.TimeoutExpired:
        raise HTTPException(status_code=408, detail="Transcript processing timed out")
    except json.JSONDecodeError as e:
        logger.error(f"Failed to parse transcript data: {e}")
        raise HTTPException(status_code=500, detail="Failed to parse transcript data")
    except Exception as e:
        logger.error(f"Transcript processing error: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Transcript processing error: {str(e)}")

@router.post("/workflows/youtube/transcript")
async def process_youtube_transcript_workflow(url: str, background_tasks: BackgroundTasks) -> Dict[str, Any]:
    """
    Process YouTube video transcript with workflow integration.
    Follows the flowchart: URL/transcript input → Gemini processing → Obsidian export
    """
    try:
        from ....services.obsidian_service import get_obsidian_service

        url = validate_youtube_url(url)
        task_id = str(uuid.uuid4())

        # Start background processing
        background_tasks.add_task(
            process_youtube_workflow_background,
            task_id=task_id,
            url=url
        )

        return {
            "task_id": task_id,
            "status": "started",
            "message": "YouTube transcript analysis workflow started",
            "workflow_steps": [
                "Extract video transcript",
                "Process with Gemini AI",
                "Generate analysis",
                "Export to Obsidian"
            ]
        }

    except Exception as e:
        logger.error(f"Failed to start YouTube workflow: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to start workflow: {str(e)}")

async def process_youtube_workflow_background(task_id: str, url: str):
    """Process YouTube transcript in background following workflow steps"""
    try:
        from ....services.obsidian_service import get_obsidian_service
        from ....providers.gemini_provider import GeminiProvider
        url = validate_youtube_url(url)

        # Step 1: Extract transcript
        project_root = Path(__file__).parent.parent.parent.parent.parent
        script_path = project_root / "scripts" / "youtube_transcript.py"

        result = subprocess.run(
            ["python3", str(script_path), url, "--no-analysis"],
            capture_output=True,
            text=True,
            cwd=str(project_root),
            timeout=60
        )

        if result.returncode != 0:
            raise Exception(f"Transcript extraction failed: {result.stderr}")

        # Parse transcript file
        output_lines = result.stdout.strip().split('\n')
        transcript_file = None
        for line in output_lines:
            if line.startswith("Transcript saved to:"):
                transcript_file = line.split(":", 1)[1].strip()
                break

        if not transcript_file:
            raise Exception("Failed to find transcript file")

        transcript_path = safe_resolve_path(transcript_file, project_root)
        with open(transcript_path, 'r', encoding='utf-8') as f:
            transcript_data = json.load(f)

        # Step 2: Process with Gemini
        gemini_provider = GeminiProvider({"enabled": True})
        analysis_prompt = f"""
        Analyze this YouTube video transcript and provide comprehensive insights:

        Title: {transcript_data.get('metadata', {}).get('title', 'Unknown')}
        Transcript: {transcript_data['transcript']}

        Please provide:
        1. Main topics and key points
        2. Summary of the content
        3. Key insights or takeaways
        4. Any calls to action or recommendations
        5. Overall assessment

        Format as JSON with keys: topics, summary, insights, recommendations, assessment.
        """

        analysis_response = await gemini_provider.generate(analysis_prompt)

        try:
            analysis = json.loads(analysis_response)
        except:
            analysis = {
                "topics": ["Analysis generated"],
                "summary": analysis_response,
                "insights": ["See summary"],
                "recommendations": [],
                "assessment": "Content analyzed"
            }

        # Step 3: Export to Obsidian
        obsidian_service = get_obsidian_service()
        obsidian_content = f"""# YouTube Video Analysis

**URL:** {url}
**Video ID:** {transcript_data['metadata']['video_id']}
**Word Count:** {transcript_data['metadata']['word_count']}
**Analysis Date:** {datetime.now().isoformat()}

## Transcript
{transcript_data['transcript']}

## Analysis

### Main Topics
{chr(10).join(f"- {topic}" for topic in analysis.get('topics', []))}

### Summary
{analysis.get('summary', 'No summary available')}

### Key Insights
{chr(10).join(f"- {insight}" for insight in analysis.get('insights', []))}

### Recommendations
{chr(10).join(f"- {rec}" for rec in analysis.get('recommendations', []))}

### Overall Assessment
{analysis.get('assessment', 'No assessment available')}
"""

        export_result = await obsidian_service.export_content(
            content=obsidian_content,
            title=f"YouTube_Analysis_{transcript_data['metadata']['video_id']}",
            folder="YouTube_Analyses"
        )

        # Broadcast completion
        try:
            from ....main import broadcast_dashboard_update
            await broadcast_dashboard_update("youtube_workflow_completed", {
                "task_id": task_id,
                "status": "completed",
                "url": url,
                "video_id": transcript_data['metadata']['video_id'],
                "obsidian_export": export_result
            })
        except:
            pass

    except Exception as e:
        logger.error(f"YouTube workflow failed: {str(e)}")
        try:
            from ....main import broadcast_dashboard_update
            await broadcast_dashboard_update("youtube_workflow_completed", {
                "task_id": task_id,
                "status": "failed",
                "url": url,
                "error": str(e)
            })
        except:
            pass

@router.post("/transcript/analyze")
async def analyze_transcript(request: Dict[str, Any]) -> Dict[str, Any]:
    """
    Analyze a YouTube transcript that was copied from youtubetotranscript.com
    """
    try:
        transcript_text = request.get("transcript", "")
        video_url = request.get("url", "")

        if not transcript_text:
            raise HTTPException(status_code=400, detail="Transcript text is required")

        # Extract video ID for metadata
        video_id = None
        if video_url:
            import re
            match = re.search(r'(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})', video_url)
            if match:
                video_id = match.group(1)

        # Process the transcript with Gemini for analysis
        from ....providers.gemini_provider import GeminiProvider
        gemini_provider = GeminiProvider({"enabled": True})

        analysis_prompt = f"""
        Analyze this YouTube video transcript and provide comprehensive insights:

        Transcript: {transcript_text[:10000]}  # Limit to avoid token limits

        Please provide:
        1. Main topics and key points
        2. Summary of the content (2-3 paragraphs)
        3. Key insights or takeaways (bullet points)
        4. Any calls to action or recommendations
        5. Overall assessment

        Format as JSON with keys: topics (array), summary (string), insights (array), recommendations (array), assessment (string).
        """

        analysis_response = await gemini_provider.generate(analysis_prompt)

        try:
            analysis = json.loads(analysis_response)
        except:
            # Fallback if JSON parsing fails
            analysis = {
                "topics": ["Content analyzed"],
                "summary": analysis_response,
                "insights": ["Analysis completed"],
                "recommendations": [],
                "assessment": "Transcript processed successfully"
            }

        # Calculate basic statistics
        word_count = len(transcript_text.split())
        sentences = transcript_text.split('.')
        total_sentences = len([s for s in sentences if s.strip()])

        # Simple keyword extraction (top 10 most frequent words)
        words = transcript_text.lower().split()
        word_freq = {}
        for word in words:
            if len(word) > 3:  # Skip short words
                word_freq[word] = word_freq.get(word, 0) + 1

        top_keywords = sorted(word_freq.items(), key=lambda x: x[1], reverse=True)[:10]

        return {
            "success": True,
            "video_id": video_id or "unknown",
            "transcript": transcript_text,
            "word_count": word_count,
            "analysis": {
                "statistics": {
                    "total_words": word_count,
                    "total_sentences": total_sentences,
                    "average_words_per_sentence": round(word_count / max(total_sentences, 1), 1),
                    "top_keywords": top_keywords
                },
                "summary": {
                    "length_category": "long" if word_count > 1000 else "medium" if word_count > 500 else "short",
                    "estimated_reading_time_minutes": max(1, round(word_count / 200)),  # Rough estimate
                    "main_topics": analysis.get("topics", [])
                }
            }
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Transcript analysis error: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Analysis failed: {str(e)}")
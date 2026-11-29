from pydantic import BaseModel, Field, ConfigDict
from typing import List, Optional, Union, Dict, Any
from datetime import datetime

class WorkflowMetadata(BaseModel):
    createdAt: Optional[str] = Field(None, format="date-time")
    updatedAt: Optional[str] = Field(None, format="date-time")
    tags: List[str] = Field(default_factory=list)
    description: Optional[str] = None
    category: Optional[str] = Field(default="general")
    author: Optional[str] = None
    isPublic: bool = Field(default=False)
    version: int = Field(default=1)
    thumbnail: Optional[str] = None

class Node(BaseModel):
    model_config = ConfigDict(extra='allow')  # Allow extra fields for node-specific configurations

    id: str
    name: str = Field(..., description="Human-readable node name")
    type: str = Field(..., description="Node type identifier")
    description: Optional[str] = None
    inputs: Dict[str, Any] = Field(default_factory=dict, description="Input data mapping")
    outputs: Dict[str, Any] = Field(default_factory=dict, description="Output data mapping")
    next: Optional[Union[str, List[str]]] = Field(None, description="Next node(s) to execute")
    retries: int = Field(default=3, description="Number of retry attempts on failure")
    timeout: int = Field(default=300, description="Timeout in seconds")
    retry_delay: int = Field(default=1, description="Delay between retries in seconds")
    tags: List[str] = Field(default_factory=list, description="Node tags for categorization")
    created_at: Optional[str] = Field(None, format="date-time")
    updated_at: Optional[str] = Field(None, format="date-time")
    status: str = Field(default="pending", description="Current node status")
    execution_time: Optional[float] = Field(None, description="Time taken to execute")
    error_message: Optional[str] = Field(None, description="Last error message")

class Edge(BaseModel):
    id: str
    source: Optional[str] = None
    target: Optional[str] = None
    from_: Optional[str] = Field(None, alias="from")
    to: Optional[str] = None
    label: Optional[str] = None
    type: Optional[str] = None
    sourceHandle: Optional[str] = Field(None, description="Output port on the source node (React Flow handle id)")
    targetHandle: Optional[str] = Field(None, description="Input port on the target node (React Flow handle id)")
    meta: Dict[str, Any] = Field(default_factory=dict)

class Workflow(BaseModel):
    model_config = ConfigDict(extra='allow')  # Allow execution_data to be set dynamically

    id: str = ""
    name: str = ""
    schedule_interval_seconds: Optional[int] = Field(None, description="Repeat interval in seconds; null = manual only")
    schedule_enabled: bool = Field(False, description="Whether scheduler should run this workflow")
    last_scheduled_at: Optional[str] = Field(None, description="ISO timestamp of last scheduled run")
    description: Optional[str] = None
    metadata: Optional[WorkflowMetadata] = None
    nodes: List[Node] = Field(default_factory=list)
    edges: List[Edge] = Field(default_factory=list)
    subgraphs: Dict[str, Any] = Field(
        default_factory=dict,
        description="Inline molecules (Subgraph JSON) keyed by id; library molecules need not be listed",
    )
    execution_options: Dict[str, Any] = Field(
        default_factory=dict,
        description="Saved run options, e.g. {'mode': 'live', 'headless': false, 'auth_profile': 'ebay'}",
    )

    @property
    def nodeCount(self) -> int:
        return len(self.nodes)

    @property
    def edgeCount(self) -> int:
        return len(self.edges)

class WorkflowExecution(BaseModel):
    id: str
    workflow_id: str
    status: str  # "pending", "running", "completed", "failed"
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    results: Optional[dict] = None

class Run(BaseModel):
    id: str
    workflow_id: str
    status: str  # "pending", "running", "completed", "failed"
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    execution_time: Optional[float] = None
    execution_order: List[str] = []
    node_results: Dict[str, Any] = {}
    execution_options: Dict[str, Any] = {}
    node_timings: Dict[str, Any] = Field(default_factory=dict)
    node_types: Dict[str, Any] = Field(default_factory=dict)
    error: Optional[str] = None

class Result(BaseModel):
    id: str
    run_id: str
    workflow_id: str
    data: Dict[str, Any]
    created_at: datetime = datetime.now()
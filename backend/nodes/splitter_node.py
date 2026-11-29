"""
Query Splitter Node

Splits a query into multiple sub-queries using AI, outputs to multiple branches for parallel processing.
"""

from typing import Dict, Any, List
from ..base_node import BaseNode
from ...providers.gemini_automation import GeminiAutomation

class QuerySplitterNode(BaseNode):
    def __init__(self, num_splits: int = 3, model: str = 'gemini-pro', structure: str = 'json_array', **kwargs):
        super().__init__(
            name='Query Splitter',
            type='splitter',
            description='Split query for parallel processing',
            inputs=['query'],
            outputs=['split_queries'],
            **kwargs
        )
        self.num_splits = num_splits
        self.model = model
        self.structure = structure
        self.gemini = GeminiAutomation(model=self.model)

    async def execute(self, context: Dict[str, Any]) -> Dict[str, Any]:
        try:
            input_query = self.get_input_value(context, 'query')
            if not input_query:
                raise ValueError('No query to split')

            # Prompt for splitting
            split_prompt = f"""Take this complex query and split it into {self.num_splits} separate research tasks.

Query: {input_query}

Output in structured JSON array with {self.num_splits} objects, each with 'query' field containing a sub-query.
Ensure the sub-queries cover the full scope when combined, optimized for deep research (e.g., 7 sub-questions each).

Example output:\n[{"query": "sub1"}, {"query": "sub2"}, ...]"""

            # Call AI to split
            response = await self.gemini.generate(split_prompt)
            split_queries = self.gemini.parse_json_array(response, 'query')

            if len(split_queries) != self.num_splits:
                raise ValueError(f'Expected {self.num_splits} splits, got {len(split_queries)}')

            output = {
                'split_queries': split_queries,
                'original_query': input_query,
                'num_splits': self.num_splits,
                'structure': self.structure
            }

            self.mark_completed(output)
            return output

        except Exception as e:
            error_msg = f'Splitter failed: {str(e)}'
            self.mark_failed(error_msg)
            return {'error': error_msg}

# Definition
SPLITTER_DEFINITION = {
    'type': 'splitter',
    'name': 'Query Splitter',
    'description': 'Split query into parallel research tasks',
    'version': '1.0.0',
    'inputs': ['query'],
    'outputs': ['split_queries'],
    'params_schema': {
        'type': 'object',
        'properties': {
            'num_splits': {'type': 'integer', 'minimum': 1, 'maximum': 10, 'default': 3},
            'model': {'type': 'string', 'default': 'gemini-pro'},
            'structure': {'type': 'string', 'enum': ['json_array', 'structured'], 'default': 'json_array'}
        }
    },
    'metadata': {'category': 'logic', 'tags': ['split', 'parallel', 'branch']}
}

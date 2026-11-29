"""
Deep Research Node for Gemini Provider

This node handles the full Gemini Deep Research workflow:
1. Input query
2. Click text input
3. Select deep research mode
4. Submit query
5. Wait and approve results
6. Copy to clipboard
"""

from typing import Dict, Any, List, Optional
from ..base_node import BaseNode
from ...providers.gemini_automation import GeminiAutomation
from ...services.dom_actions import execute_action_sequence
import asyncio

class GeminiDeepResearchNode(BaseNode):
    def __init__(self, query: str = '', depth: str = 'balanced', **kwargs):
        super().__init__(
            name='Gemini Deep Research',
            type='gemini_deep_research',
            description='Perform deep research query on Gemini',
            inputs=['query'],
            outputs=['research_results'],
            **kwargs
        )
        self.query = query
        self.depth = depth
        self.automation = GeminiAutomation()

    async def execute(self, context: Dict[str, Any]) -> Dict[str, Any]:
        try:
            # Get input query
            input_query = self.get_input_value(context, 'query', self.query)
            if not input_query:
                raise ValueError('No query provided')

            self.mark_started('Navigating to Gemini...')

            # Step 1: Navigate to Gemini Deep Research page (assume tab open)
            await self.automation.navigate_to_gemini()

            # Step 2: Click text input area
            await execute_action_sequence([
                {'selector': '[contenteditable="true"]', 'action': 'click'}
            ])

            # Step 3: Type the query
            await execute_action_sequence([
                {'selector': '[contenteditable="true"]', 'action': 'type', 'value': input_query}
            ])

            # Step 4: Select deep research mode
            await execute_action_sequence([
                {'selector': 'div.label:has-text("Deep Research")', 'action': 'click'}
            ])

            # Step 5: Submit
            await execute_action_sequence([
                {'selector': 'mat-icon[fonticon="send"]', 'action': 'click'}
            ])

            # Step 6: Wait for response (4-5 seconds)
            await asyncio.sleep(5)

            # Step 7: Approve/confirm if needed
            try:
                await execute_action_sequence([
                    {'selector': 'span.mdc-button__label:has-text("Start research")', 'action': 'click'}
                ])
            except Exception as e:
                self.log_info(f'No approval needed: {e}')

            # Step 8: Wait for research completion (~2 minutes, poll for results)
            self.mark_running('Waiting for deep research... (2 min)')
            await asyncio.sleep(120)  # Adjust based on depth

            # Step 9: Copy results to clipboard
            results = await execute_action_sequence([
                {'selector': 'span.mat-mdc-list-item-title:has-text("Copy")', 'action': 'click'}
            ], return_data=True)

            output = {
                'research_results': results,
                'query': input_query,
                'depth': self.depth,
                'timestamp': asyncio.get_event_loop().time()
            }

            self.mark_completed(output)
            return {'research_results': results}

        except Exception as e:
            error_msg = f'Deep research failed: {str(e)}'
            self.log_error(error_msg)
            self.mark_failed(error_msg)
            return {'error': error_msg}

# Node definition for registry
GEMINI_DEEP_RESEARCH_DEFINITION = {
    'type': 'gemini_deep_research',
    'name': 'Gemini Deep Research',
    'description': 'Full Gemini deep research workflow with DOM automation',
    'version': '1.0.0',
    'inputs': ['query'],
    'outputs': ['research_results'],
    'params_schema': {
        'type': 'object',
        'required': ['query'],
        'properties': {
            'query': {'type': 'string', 'description': 'Research query'},
            'depth': {
                'type': 'string',
                'enum': ['shallow', 'balanced', 'deep'],
                'default': 'balanced',
                'description': 'Research depth'
            }
        }
    },
    'metadata': {
        'author': 'System',
        'category': 'provider',
        'tags': ['gemini', 'deep_research', 'automation'],
        'requires_browser': True
    }
}

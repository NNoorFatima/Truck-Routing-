"""Give every API error the same shape: {"error": "..."}, so the frontend reads them one way."""

from rest_framework.exceptions import ParseError
from rest_framework.views import exception_handler


def api_exception_handler(exc, context):
    response = exception_handler(exc, context)
    if response is None:
        return None
    if isinstance(exc, ParseError):
        response.data = {'error': 'The request body is not valid JSON.'}
    elif isinstance(response.data, dict) and 'detail' in response.data:
        response.data = {'error': str(response.data['detail'])}
    return response

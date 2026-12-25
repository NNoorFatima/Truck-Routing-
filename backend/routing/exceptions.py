"""Give every API error the same shape: {"error": "..."}, so the frontend reads them one way."""

import logging

from rest_framework import status
from rest_framework.exceptions import ParseError
from rest_framework.response import Response
from rest_framework.views import exception_handler

logger = logging.getLogger(__name__)


def api_exception_handler(exc, context):
    response = exception_handler(exc, context)
    if response is None:
        # A bug or an unexpected reply: log the details, give the user the usual shape and a plain message.
        logger.exception('Unhandled error in %s', context.get('view'), exc_info=exc)
        return Response({'error': 'Something went wrong on our side. Please try again.'},
                        status=status.HTTP_500_INTERNAL_SERVER_ERROR)
    if isinstance(exc, ParseError):
        response.data = {'error': 'The request body is not valid JSON.'}
    elif isinstance(response.data, dict) and 'detail' in response.data:
        response.data = {'error': str(response.data['detail'])}
    return response

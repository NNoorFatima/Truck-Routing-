"""Entry point for Vercel, which runs the Django app as a serverless function."""

from config.wsgi import application

# Vercel looks for a WSGI app named `app`.
app = application

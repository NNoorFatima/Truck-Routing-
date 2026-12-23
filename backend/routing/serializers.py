"""Check what the frontend sends before any outside service is called."""

from datetime import datetime, timedelta

from django.utils import timezone
from rest_framework import serializers

from .domain.checkpoints import ALLOWED_INTERVALS
from .domain.geo import haversine_miles

# A US truck may weigh 80,000 lb in total, so no load can be heavier than that.
MAX_LOAD_LB = 80_000
# Allow a little time in the past, so "leave now" still works after filling in the form.
PAST_GRACE = timedelta(hours=1)
# Forecasts get unreliable after a week, and the heatmap needs 48 h more on top.
MAX_DAYS_AHEAD = 7
MIN_TRIP_MILES = 1.0


class PointSerializer(serializers.Serializer):
    lat = serializers.FloatField(min_value=-90, max_value=90)
    lon = serializers.FloatField(min_value=-180, max_value=180)
    label = serializers.CharField(max_length=200, required=False, allow_blank=True, default='')


class TripRequestSerializer(serializers.Serializer):
    origin = PointSerializer()
    destination = PointSerializer()
    # Read as text so a time without a zone is refused instead of quietly treated as UTC.
    departure = serializers.CharField()
    load_lb = serializers.FloatField(min_value=0, max_value=MAX_LOAD_LB, error_messages={
        'min_value': 'Load cannot be negative.',
        'max_value': f'Load cannot be more than {MAX_LOAD_LB:,} lb (the US truck weight limit).',
        'invalid': 'Enter the load in pounds, as a number.',
    })
    interval_miles = serializers.ChoiceField(choices=ALLOWED_INTERVALS, default=25, error_messages={
        'invalid_choice': 'Choose a checkpoint interval of 10, 25 or 50 miles.',
    })

    def validate_departure(self, value):
        try:
            departure = datetime.fromisoformat(value)
        except ValueError:
            raise serializers.ValidationError(
                'Use an ISO date and time, e.g. 2026-12-20T08:00:00-06:00.')
        if departure.tzinfo is None:
            raise serializers.ValidationError(
                'Include a time zone, e.g. 2026-12-20T08:00:00-06:00.')

        now = timezone.now()
        if departure < now - PAST_GRACE:
            raise serializers.ValidationError('Departure cannot be in the past.')
        if departure > now + timedelta(days=MAX_DAYS_AHEAD):
            raise serializers.ValidationError(
                f'Departure must be within the next {MAX_DAYS_AHEAD} days.')
        return departure

    def validate(self, data):
        origin = (data['origin']['lat'], data['origin']['lon'])
        destination = (data['destination']['lat'], data['destination']['lon'])
        if haversine_miles(origin, destination) < MIN_TRIP_MILES:
            raise serializers.ValidationError(
                {'destination': ['Destination must be at least 1 mile from the origin.']})
        return data

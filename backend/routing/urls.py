from django.urls import path

from . import views

urlpatterns = [
    path('health/', views.health),
    path('trips/plan/', views.plan_trip),
    path('trips/heatmap/', views.trip_heatmap),
]

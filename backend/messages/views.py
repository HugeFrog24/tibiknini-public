from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView
from django.conf import settings

from .serializers import ContactMessageSerializer
from .throttle_classes import ContactMessageThrottle


class ContactMessageView(APIView):
    throttle_classes = [ContactMessageThrottle]

    def get_throttles(self):
        return [] if settings.BETTER_AUTH_CUTOVER else super().get_throttles()

    def post(self, request, format=None):
        if settings.BETTER_AUTH_CUTOVER:
            return Response({"detail": "Use the React Router contact form."}, status=410)
        data = request.data.copy()  # Make a mutable copy of the data
        data["ip_address"] = request.META.get(
            "REMOTE_ADDR"
        )  # Get the client IP address
        serializer = ContactMessageSerializer(data=data)
        if serializer.is_valid():
            serializer.save()
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

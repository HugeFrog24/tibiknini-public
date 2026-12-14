from django.conf import settings
from rest_framework import generics
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated, IsAuthenticatedOrReadOnly

from api.permissions import IsSuperuserForWrites

from .models import PrivacyPolicy, SiteInfo, TermsOfService
from .serializers import (
    PrivacyPolicySerializer,
    SiteInfoSerializer,
    SiteTitleSerializer,
    TermsOfServiceSerializer,
)


class SiteInfoView(generics.RetrieveUpdateAPIView):
    queryset = SiteInfo.objects.all()
    serializer_class = SiteInfoSerializer
    permission_classes = [IsAuthenticated, IsSuperuserForWrites]

    def get_object(self):
        return SiteInfo.objects.first()

    def update(self, request, *args, **kwargs):
        if settings.BETTER_AUTH_CUTOVER:
            return Response({"detail": "Use the React Router site settings route."}, status=410)
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        if settings.BETTER_AUTH_CUTOVER:
            return Response({"detail": "Use the React Router site settings route."}, status=410)
        return super().partial_update(request, *args, **kwargs)



class SiteTitleView(generics.RetrieveAPIView):
    queryset = SiteInfo.objects.all()
    serializer_class = SiteTitleSerializer
    permission_classes = [IsAuthenticatedOrReadOnly, IsSuperuserForWrites]

    def get_throttles(self):
        # A page render reads this tiny public value; it must not consume the
        # same quota as login or other API actions. Keep the default on writes.
        return [] if self.request.method == "GET" else super().get_throttles()

    def get_object(self):
        return SiteInfo.objects.first()

    def put(self, request, *args, **kwargs):
        if settings.BETTER_AUTH_CUTOVER:
            return Response({"detail": "Use the React Router site settings route."}, status=410)
        site_info = self.get_object()
        site_info.site_title = request.data.get('site_name')
        site_info.save()
        return Response(self.get_serializer(site_info).data)


class PrivacyPolicyView(generics.RetrieveAPIView):
    queryset = PrivacyPolicy.objects.all()
    serializer_class = PrivacyPolicySerializer

    def get_object(self):
        privacy_policy = PrivacyPolicy.objects.first()
        privacy_policy.content = privacy_policy.get_content()
        return privacy_policy


class TermsOfServiceView(generics.RetrieveAPIView):
    queryset = TermsOfService.objects.all()
    serializer_class = TermsOfServiceSerializer

    def get_object(self):
        terms_of_service = TermsOfService.objects.first()
        terms_of_service.content = terms_of_service.get_content()
        return terms_of_service
from django.conf import settings

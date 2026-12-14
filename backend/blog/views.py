from django.contrib.auth import get_user_model
from django.conf import settings
from django.shortcuts import get_object_or_404
from rest_framework import generics, status, viewsets
from rest_framework.permissions import AllowAny, IsAuthenticated, IsAuthenticatedOrReadOnly
from rest_framework.response import Response
from celery.result import AsyncResult

from api.permissions import IsVisibleOrAuthorOrStaff

from .models import BlogPost, Comment
from .pagination import CustomPageNumberPagination
from .serializers import BlogPostSerializer, CommentSerializer
from .task_receipts import resolve_task_receipt

User = get_user_model()


class BlogPostTaskStatusView(generics.GenericAPIView):
    """
    Check the status of a blog post creation task.
    """
    permission_classes = [IsAuthenticated]
    
    def get(self, request, task_id):
        if settings.BETTER_AUTH_CUTOVER:
            return Response({"detail": "Legacy Celery task status has retired."}, status=410)
        task_id = resolve_task_receipt(task_id, request.user, "post-create")
        try:
            result = AsyncResult(task_id)
            
            if result.ready():
                if result.successful():
                    task_result = result.get()
                    if task_result.get('success'):
                        return Response({
                            'status': 'completed',
                            'result': task_result
                        })
                    else:
                        return Response({
                            'status': 'failed',
                            'error': task_result.get('error', 'Unknown error')
                        }, status=status.HTTP_400_BAD_REQUEST)
                else:
                    return Response({
                        'status': 'failed',
                        'error': str(result.result)
                    }, status=status.HTTP_400_BAD_REQUEST)
            else:
                return Response({
                    'status': 'processing',
                    'message': 'Task is still being processed'
                })
                
        except Exception as e:
            return Response({
                'status': 'error',
                'error': f'Failed to check task status: {str(e)}'
            }, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class BlogPostUpdateTaskStatusView(generics.GenericAPIView):
    """
    Check the status of a blog post update task.
    """
    permission_classes = [IsAuthenticated]
    
    def get(self, request, pk, task_id):
        if settings.BETTER_AUTH_CUTOVER:
            return Response({"detail": "Legacy Celery task status has retired."}, status=410)
        task_id = resolve_task_receipt(task_id, request.user, "post-update", pk)
        try:
            result = AsyncResult(task_id)
            
            if result.ready():
                if result.successful():
                    task_result = result.get()
                    if task_result.get('success'):
                        return Response({
                            'status': 'completed',
                            'result': task_result
                        })
                    else:
                        return Response({
                            'status': 'failed',
                            'error': task_result.get('error', 'Unknown error')
                        }, status=status.HTTP_400_BAD_REQUEST)
                else:
                    return Response({
                        'status': 'failed',
                        'error': str(result.result)
                    }, status=status.HTTP_400_BAD_REQUEST)
            else:
                return Response({
                    'status': 'processing',
                    'message': 'Task is still being processed'
                })
                
        except Exception as e:
            return Response({
                'status': 'error',
                'error': f'Failed to check task status: {str(e)}'
            }, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class BlogPostDeleteTaskStatusView(generics.GenericAPIView):
    """
    Check the status of a blog post deletion task.
    """
    permission_classes = [IsAuthenticated]
    
    def get(self, request, pk, task_id):
        if settings.BETTER_AUTH_CUTOVER:
            return Response({"detail": "Legacy Celery task status has retired."}, status=410)
        task_id = resolve_task_receipt(task_id, request.user, "post-delete", pk)
        try:
            result = AsyncResult(task_id)
            
            if result.ready():
                if result.successful():
                    task_result = result.get()
                    if task_result.get('success'):
                        return Response({
                            'status': 'completed',
                            'result': task_result
                        })
                    else:
                        return Response({
                            'status': 'failed',
                            'error': task_result.get('error', 'Unknown error')
                        }, status=status.HTTP_400_BAD_REQUEST)
                else:
                    return Response({
                        'status': 'failed',
                        'error': str(result.result)
                    }, status=status.HTTP_400_BAD_REQUEST)
            else:
                return Response({
                    'status': 'processing',
                    'message': 'Task is still being processed'
                })
                
        except Exception as e:
            return Response({
                'status': 'error',
                'error': f'Failed to check task status: {str(e)}'
            }, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class BlogPostList(generics.ListAPIView):
    """Legacy public listing remains readable; post writes use /content/posts."""

    serializer_class = BlogPostSerializer
    pagination_class = CustomPageNumberPagination
    permission_classes = [AllowAny]

    def get_queryset(self):
        return BlogPost.objects.filter(hidden=False, is_draft=False).order_by(
            "-pub_date"
        )


class BlogPostDetail(generics.RetrieveAPIView):
    """Preserve legacy detail reads while refusing old post write methods."""

    queryset = BlogPost.objects.all()
    serializer_class = BlogPostSerializer
    lookup_field = "pk"
    permission_classes = [IsVisibleOrAuthorOrStaff]


class BlogPostsByUserView(generics.ListAPIView):
    serializer_class = BlogPostSerializer

    def get_queryset(self):
        username = self.kwargs["username"]
        # Check if the username is the reserved keyword "me"
        if username == "me":
            user = self.request.user
            if (
                not user.is_authenticated
            ):  # Handle the case when the user is not authenticated
                return BlogPost.objects.none()
            return BlogPost.objects.filter(
                author=user, hidden=False, is_draft=False
            ).order_by("-pub_date")
        else:
            user = get_object_or_404(User, username=username)
            return BlogPost.objects.filter(
                author=user, hidden=False, is_draft=False
            ).order_by("-pub_date")


class CommentTaskStatusView(generics.GenericAPIView):
    """
    Check the status of a comment task.
    """
    permission_classes = [IsAuthenticated]
    
    def get(self, request, post_id, task_id):
        if settings.BETTER_AUTH_CUTOVER:
            return Response({"detail": "Legacy Celery task status has retired."}, status=410)
        task_id = resolve_task_receipt(task_id, request.user, "comment", post_id)
        try:
            result = AsyncResult(task_id)
            
            if result.ready():
                if result.successful():
                    task_result = result.get()
                    if task_result.get('success'):
                        return Response({
                            'status': 'completed',
                            'result': task_result
                        })
                    else:
                        return Response({
                            'status': 'failed',
                            'error': task_result.get('error', 'Unknown error')
                        }, status=status.HTTP_400_BAD_REQUEST)
                else:
                    return Response({
                        'status': 'failed',
                        'error': str(result.result)
                    }, status=status.HTTP_400_BAD_REQUEST)
            else:
                return Response({
                    'status': 'processing',
                    'message': 'Task is still being processed'
                })
                
        except Exception as e:
            return Response({
                'status': 'error',
                'error': f'Failed to check task status: {str(e)}'
            }, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class CommentViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = CommentSerializer
    lookup_field = "pk"
    permission_classes = [IsAuthenticatedOrReadOnly, IsVisibleOrAuthorOrStaff]

    def get_permissions(self):
        # Report retired methods as 405 even for anonymous callers.
        if self.request.method not in ("GET", "HEAD", "OPTIONS"):
            return [AllowAny()]
        return super().get_permissions()

    def get_queryset(self):
        post_id = self.kwargs.get("post_id")
        post = get_object_or_404(BlogPost, id=post_id)
        self.check_object_permissions(self.request, post)
        return Comment.objects.filter(blog_post_id=post_id, hidden=False).order_by("-pub_date")


class CommentListView(generics.ListAPIView):
    serializer_class = CommentSerializer
    permission_classes = [IsAuthenticatedOrReadOnly]

    def get_queryset(self):
        post_id = self.kwargs.get("post_id")
        return Comment.objects.filter(blog_post_id=post_id, hidden=False).order_by("-pub_date")

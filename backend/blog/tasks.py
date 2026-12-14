import logging
from celery import shared_task
from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from .models import BlogPost, Comment

logger = logging.getLogger(__name__)
User = get_user_model()


# Keep these names registered so restored Redis messages are consumed safely.
# Direct post writes now happen only through React Router resource actions.
def _retired_post_write():
    return {"success": False, "error": "Django post writes retired; use /content/posts"}


@shared_task
def process_blog_post_creation(*_args, **_kwargs):
    return _retired_post_write()


@shared_task
def process_blog_post_update(*_args, **_kwargs):
    return _retired_post_write()


@shared_task
def process_blog_post_deletion(*_args, **_kwargs):
    return _retired_post_write()


@shared_task
def process_content_analysis(post_id):
    """
    Analyze blog post content for spam, inappropriate content, etc.
    Uses the moderation system's content analyzer.
    
    Args:
        post_id: ID of the BlogPost to analyze
    """
    try:
        from moderation.content_analyzer import content_analyzer
        
        blog_post = BlogPost.objects.get(id=post_id)
        
        # Combine title and content for analysis
        full_content = f"{blog_post.title}\n\n{blog_post.content}"
        
        # Perform content analysis
        analysis_result = content_analyzer.analyze_content(full_content, blog_post)
        
        # Log the results
        if analysis_result['flagged_words']:
            logger.warning(
                f"Content analysis flagged blog post {post_id}: "
                f"Score {analysis_result['severity_score']}, "
                f"Max severity: {analysis_result['max_severity']}, "
                f"Flagged words: {len(analysis_result['flagged_words'])}"
            )
            
            # Log details of flagged content
            for flagged in analysis_result['flagged_words']:
                logger.info(
                    f"Flagged word in post {post_id}: '{flagged['word']}' "
                    f"(severity: {flagged['severity']}, matches: {flagged['match_count']})"
                )
        else:
            logger.info(f"Content analysis completed for blog post {post_id} - content appears clean")
        
        # Prepare response
        response = {
            "success": True,
            "post_id": post_id,
            "analysis": {
                "severity_score": analysis_result['severity_score'],
                "max_severity": analysis_result['max_severity'],
                "flagged_word_count": analysis_result['flagged_word_count'],
                "action_required": analysis_result['action_required'],
                "auto_hidden": analysis_result.get('auto_hide', False),
                "summary": analysis_result['analysis_summary']
            }
        }
        
        # If content was auto-hidden, include that in the response
        if analysis_result.get('auto_hide', False):
            response["warning"] = "Content was automatically hidden due to critical violations"
        
        return response
        
    except BlogPost.DoesNotExist:
        logger.error(f"BlogPost {post_id} not found for content analysis")
        return {"success": False, "error": "Blog post not found"}
    except Exception as e:
        logger.error(f"Error analyzing content for post {post_id}: {str(e)}", exc_info=True)
        return {"success": False, "error": str(e)}


@shared_task
def send_post_notifications(post_id, action='created'):
    """
    Send notifications when blog posts are created or updated.
    This is a placeholder for future notification features.
    
    Args:
        post_id: ID of the BlogPost
        action: 'created' or 'updated'
    """
    try:
        blog_post = BlogPost.objects.get(id=post_id)
        
        # Placeholder for notification logic
        # Future implementations could include:
        # - Email notifications to followers
        # - Push notifications
        # - Social media integration
        # - RSS feed updates
        
        logger.info(f"Notifications sent for blog post {post_id} ({action})")
        return {"success": True, "post_id": post_id, "action": action}
        
    except BlogPost.DoesNotExist:
        logger.error(f"BlogPost {post_id} not found for notifications")
        return {"success": False, "error": "Blog post not found"}
    except Exception as e:
        logger.error(f"Error sending notifications for post {post_id}: {str(e)}", exc_info=True)
        return {"success": False, "error": str(e)}


@shared_task(bind=True, max_retries=3)
def process_comment_creation(self, user_id, post_id, comment_data):
    """
    Process comment creation asynchronously.
    
    Args:
        user_id: ID of the user creating the comment
        post_id: ID of the blog post being commented on
        comment_data: Dictionary containing comment data
        
    Returns:
        Dictionary with success status and comment details
    """
    try:
        with transaction.atomic():
            # Get the user and blog post
            try:
                user = User.objects.get(id=user_id)
                blog_post = BlogPost.objects.get(id=post_id)
            except User.DoesNotExist:
                logger.error(f"User {user_id} not found")
                return {"success": False, "error": "User not found"}
            except BlogPost.DoesNotExist:
                logger.error(f"BlogPost {post_id} not found")
                return {"success": False, "error": "Blog post not found"}
            
            # Create the comment
            try:
                comment = Comment.objects.create(
                    author=user,
                    blog_post=blog_post,
                    content=comment_data['content']
                )
                
                logger.info(f"Successfully created comment {comment.id} for post {post_id} by user {user.username}")
                
                # Trigger content analysis for the comment
                if not comment.hidden:  # Only analyze if not already hidden
                    try:
                        process_comment_content_analysis.delay(comment.id)
                        logger.info(f"Queued content analysis for comment {comment.id}")
                    except Exception as e:
                        logger.warning(f"Failed to queue content analysis for comment {comment.id}: {e}")
                
                # Create notification for the blog post author
                try:
                    from notifications.tasks import create_comment_notification
                    create_comment_notification.delay(comment.id, blog_post.author.id, user.id)
                    logger.info(f"Queued comment notification for post author {blog_post.author.id}")
                except Exception as e:
                    logger.warning(f"Failed to queue comment notification: {e}")
                
                return {
                    "success": True,
                    "comment_id": comment.id,
                    "content": comment.content,
                    "author": comment.author.username,
                    "created_at": comment.pub_date.isoformat(),
                    "post_id": post_id
                }
                
            except ValidationError as e:
                logger.error(f"Validation error creating comment: {str(e)}")
                return {"success": False, "error": f"Validation error: {str(e)}"}
            except Exception as e:
                logger.error(f"Error creating comment: {str(e)}")
                return {"success": False, "error": f"Failed to create comment: {str(e)}"}
                
    except Exception as exc:
        logger.error(f"Unexpected error processing comment creation: {str(exc)}", exc_info=True)
        
        # Retry with exponential backoff for transient errors
        if self.request.retries < self.max_retries:
            countdown = 60 * (2 ** self.request.retries)  # 60s, 120s, 240s
            logger.info(f"Retrying comment creation in {countdown} seconds (attempt {self.request.retries + 1})")
            raise self.retry(exc=exc, countdown=countdown)
        else:
            logger.error(f"Max retries exceeded for comment creation")
            return {"success": False, "error": f"Max retries exceeded: {str(exc)}"}


@shared_task(bind=True, max_retries=3)
def process_comment_update(self, comment_id, user_id, comment_data):
    """
    Process comment update asynchronously.
    
    Args:
        comment_id: ID of the comment to update
        user_id: ID of the user updating the comment
        comment_data: Dictionary containing updated comment data
        
    Returns:
        Dictionary with success status and updated comment details
    """
    try:
        with transaction.atomic():
            # Get the comment and verify ownership
            try:
                comment = Comment.objects.select_for_update().get(id=comment_id)
                user = User.objects.get(id=user_id)
            except Comment.DoesNotExist:
                logger.error(f"Comment {comment_id} not found")
                return {"success": False, "error": "Comment not found"}
            except User.DoesNotExist:
                logger.error(f"User {user_id} not found")
                return {"success": False, "error": "User not found"}
            
            # Check permissions
            if comment.author != user and not user.is_staff:
                logger.warning(f"User {user.username} attempted to update comment {comment_id} without permission")
                return {"success": False, "error": "Permission denied: You can only edit your own comments"}
            
            # Store original content for comparison
            original_content = comment.content
            
            # Update comment fields
            try:
                if 'content' in comment_data:
                    comment.content = comment_data['content']
                
                comment.save()
                
                logger.info(f"Successfully updated comment {comment_id} by user {user.username}")
                
                # Trigger content analysis if content changed
                if 'content' in comment_data and comment_data['content'] != original_content:
                    if not comment.hidden:  # Only analyze if not already hidden
                        try:
                            process_comment_content_analysis.delay(comment.id)
                            logger.info(f"Queued content analysis for updated comment {comment.id}")
                        except Exception as e:
                            logger.warning(f"Failed to queue content analysis for updated comment {comment.id}: {e}")
                
                return {
                    "success": True,
                    "comment_id": comment.id,
                    "content": comment.content,
                    "author": comment.author.username,
                    "updated_at": comment.pub_date.isoformat(),
                    "post_id": comment.blog_post.id
                }
                
            except ValidationError as e:
                logger.error(f"Validation error updating comment {comment_id}: {str(e)}")
                return {"success": False, "error": f"Validation error: {str(e)}"}
            except Exception as e:
                logger.error(f"Error updating comment {comment_id}: {str(e)}")
                return {"success": False, "error": f"Failed to update comment: {str(e)}"}
                
    except Exception as exc:
        logger.error(f"Unexpected error processing comment update for comment {comment_id}: {str(exc)}", exc_info=True)
        
        # Retry with exponential backoff for transient errors
        if self.request.retries < self.max_retries:
            countdown = 60 * (2 ** self.request.retries)  # 60s, 120s, 240s
            logger.info(f"Retrying comment update for comment {comment_id} in {countdown} seconds (attempt {self.request.retries + 1})")
            raise self.retry(exc=exc, countdown=countdown)
        else:
            logger.error(f"Max retries exceeded for comment update of comment {comment_id}")
            return {"success": False, "error": f"Max retries exceeded: {str(exc)}"}


@shared_task(bind=True, max_retries=3)
def process_comment_deletion(self, comment_id, user_id):
    """
    Process comment deletion asynchronously.
    
    Args:
        comment_id: ID of the comment to delete
        user_id: ID of the user deleting the comment
        
    Returns:
        Dictionary with success status and deletion details
    """
    try:
        with transaction.atomic():
            # Get the comment and verify ownership
            try:
                comment = Comment.objects.select_for_update().get(id=comment_id)
                user = User.objects.get(id=user_id)
            except Comment.DoesNotExist:
                logger.error(f"Comment {comment_id} not found for deletion")
                return {"success": False, "error": "Comment not found"}
            except User.DoesNotExist:
                logger.error(f"User {user_id} not found")
                return {"success": False, "error": "User not found"}
            
            # Check permissions
            if comment.author != user and not user.is_staff:
                logger.warning(f"User {user.username} attempted to delete comment {comment_id} without permission")
                return {"success": False, "error": "Permission denied: You can only delete your own comments"}
            
            # Store comment details before deletion
            comment_details = {
                "comment_id": comment.id,
                "content": comment.content[:50] + ('...' if len(comment.content) > 50 else ''),
                "author": comment.author.username,
                "post_id": comment.blog_post.id,
                "deleted_at": timezone.now().isoformat()
            }
            
            # Delete the comment
            try:
                comment.delete()
                
                logger.info(f"Successfully deleted comment {comment_id} by user {user.username}")
                
                return {
                    "success": True,
                    **comment_details
                }
                
            except Exception as e:
                logger.error(f"Error deleting comment {comment_id}: {str(e)}")
                return {"success": False, "error": f"Failed to delete comment: {str(e)}"}
                
    except Exception as exc:
        logger.error(f"Unexpected error processing comment deletion for comment {comment_id}: {str(exc)}", exc_info=True)
        
        # Retry with exponential backoff for transient errors
        if self.request.retries < self.max_retries:
            countdown = 60 * (2 ** self.request.retries)  # 60s, 120s, 240s
            logger.info(f"Retrying comment deletion for comment {comment_id} in {countdown} seconds (attempt {self.request.retries + 1})")
            raise self.retry(exc=exc, countdown=countdown)
        else:
            logger.error(f"Max retries exceeded for comment deletion of comment {comment_id}")
            return {"success": False, "error": f"Max retries exceeded: {str(exc)}"}


@shared_task
def process_comment_content_analysis(comment_id):
    """
    Analyze comment content for inappropriate material.
    
    Args:
        comment_id: ID of the comment to analyze
        
    Returns:
        Dictionary with analysis results
    """
    try:
        from moderation.content_analyzer import content_analyzer
        
        comment = Comment.objects.get(id=comment_id)
        
        # Analyze the comment content
        analysis_result = content_analyzer.analyze_content(comment.content, comment)
        
        # Log the results
        if analysis_result['flagged_words']:
            logger.warning(
                f"Content analysis flagged comment {comment_id}: "
                f"Score {analysis_result['severity_score']}, "
                f"Max severity: {analysis_result['max_severity']}, "
                f"Flagged words: {len(analysis_result['flagged_words'])}"
            )
            
            # Log details of flagged content
            for flagged in analysis_result['flagged_words']:
                logger.info(
                    f"Flagged word in comment {comment_id}: '{flagged['word']}' "
                    f"(severity: {flagged['severity']}, matches: {flagged['match_count']})"
                )
        else:
            logger.info(f"Content analysis completed for comment {comment_id} - content appears clean")
        
        # Prepare response
        response = {
            "success": True,
            "comment_id": comment_id,
            "analysis": {
                "severity_score": analysis_result['severity_score'],
                "max_severity": analysis_result['max_severity'],
                "flagged_word_count": analysis_result['flagged_word_count'],
                "action_required": analysis_result['action_required'],
                "auto_hidden": analysis_result.get('auto_hide', False),
                "summary": analysis_result['analysis_summary']
            }
        }
        
        # If content was auto-hidden, include that in the response
        if analysis_result.get('auto_hide', False):
            response["warning"] = "Comment was automatically hidden due to critical violations"
        
        return response
        
    except Comment.DoesNotExist:
        logger.error(f"Comment {comment_id} not found for content analysis")
        return {"success": False, "error": "Comment not found"}
    except Exception as e:
        logger.error(f"Error analyzing content for comment {comment_id}: {str(e)}", exc_info=True)
        return {"success": False, "error": str(e)}

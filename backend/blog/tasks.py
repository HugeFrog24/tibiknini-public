import logging
from celery import shared_task
from django.conf import settings
from .models import BlogPost

logger = logging.getLogger(__name__)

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
    if settings.BETTER_AUTH_CUTOVER:
        return {"success": False, "error": "Django content analysis retired"}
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
    if settings.BETTER_AUTH_CUTOVER:
        return {"success": False, "error": "Django post notifications retired"}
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


# Retain task names for messages already present in a restored Redis queue.
# They must not mutate comments after the React Router write cutover.
def _retired_comment_write():
    return {"success": False, "error": "Django comment writes retired; use /content/posts/:id/comments"}


@shared_task
def process_comment_creation(*_args, **_kwargs):
    return _retired_comment_write()


@shared_task
def process_comment_update(*_args, **_kwargs):
    return _retired_comment_write()


@shared_task
def process_comment_deletion(*_args, **_kwargs):
    return _retired_comment_write()


@shared_task
def process_comment_content_analysis(*_args, **_kwargs):
    return _retired_comment_write()

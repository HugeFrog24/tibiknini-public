import logging
from celery import shared_task
from django.conf import settings

logger = logging.getLogger(__name__)


@shared_task(bind=True, max_retries=3)
def process_moderation_review(self, report_id, reviewer_id, verdict, note=""):
    # Keep the Celery task name registered for a restored Redis queue.
    return {"success": False, "error": "Django moderation reviews retired"}


@shared_task
def cleanup_old_moderation_actions(days_old=90):
    """
    Periodic task to clean up old moderation actions and optimize database.
    
    Args:
        days_old: Number of days after which to consider actions as old
    """
    if settings.BETTER_AUTH_CUTOVER:
        return {"success": False, "error": "Django moderation cleanup retired"}
    from django.utils import timezone
    from datetime import timedelta
    from .models import ModerationAction
    
    try:
        cutoff_date = timezone.now() - timedelta(days=days_old)
        
        # Count actions to be cleaned up
        old_actions = ModerationAction.objects.filter(performed_at__lt=cutoff_date)
        count = old_actions.count()
        
        if count > 0:
            # Delete old actions (keep recent ones for audit purposes)
            deleted_count = old_actions.delete()[0]
            logger.info(f"Cleaned up {deleted_count} old moderation actions older than {days_old} days")
            return {"success": True, "cleaned_up": deleted_count}
        else:
            logger.info(f"No moderation actions older than {days_old} days found")
            return {"success": True, "cleaned_up": 0}
            
    except Exception as e:
        logger.error(f"Failed to cleanup old moderation actions: {str(e)}", exc_info=True)
        return {"success": False, "error": str(e)}


@shared_task
def generate_moderation_report():
    """
    Generate periodic moderation statistics report.
    """
    if settings.BETTER_AUTH_CUTOVER:
        return {"success": False, "error": "Use the live maintenance view"}
    from django.utils import timezone
    from datetime import timedelta
    from .models import ContentReport, UserWarning
    
    try:
        # Get stats for the last 30 days
        thirty_days_ago = timezone.now() - timedelta(days=30)
        
        stats = {
            "period": "last_30_days",
            "reports": {
                "total": ContentReport.objects.filter(reported_at__gte=thirty_days_ago).count(),
                "pending": ContentReport.objects.filter(reported_at__gte=thirty_days_ago, verdict='pending').count(),
                "upheld": ContentReport.objects.filter(reported_at__gte=thirty_days_ago, verdict__startswith='upheld').count(),
                "rejected": ContentReport.objects.filter(reported_at__gte=thirty_days_ago, verdict='rejected').count(),
            },
            "warnings": {
                "total": UserWarning.objects.filter(issued_at__gte=thirty_days_ago).count(),
            },
            "generated_at": timezone.now().isoformat()
        }
        
        logger.info(f"Generated moderation report: {stats}")
        return stats
        
    except Exception as e:
        logger.error(f"Failed to generate moderation report: {str(e)}", exc_info=True)
        return {"success": False, "error": str(e)}

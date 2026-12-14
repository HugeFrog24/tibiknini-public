import * as React from "react";
import { useNavigate, Link } from "react-router";
import FavoriteIcon from '@mui/icons-material/Favorite';
import EditIcon from '@mui/icons-material/Edit';
import ShareIcon from '@mui/icons-material/Share';
import DeleteIcon from '@mui/icons-material/Delete';
import FlagIcon from '@mui/icons-material/Flag';
import ReactMarkdown from "react-markdown";
import {
    Avatar,
    Typography,
    Box,
    Chip,
    IconButton,
    Container,
    Paper,
    Dialog,
    DialogTitle,
    DialogContent,
    DialogActions,
    Select,
    MenuItem,
    FormControl,
    InputLabel,
    TextField,
    Button,
    Tooltip,
    Alert
} from '@mui/material';

import UserContext, { type UserContextType } from "../contexts/UserContext";
import BlogPostComments from "./BlogPostComments";
import { showToastMessage, ACTIONS } from "../constants/Constants";
import { useBlogPost } from "../hooks/useBlogPost";
import { TOAST_MESSAGES } from "../constants/toastMessages";
import { toast } from "react-toastify";
import { useReportSubmission } from "../hooks/useReportSubmission";

interface Author {
    id: number;
    username: string;
    image: string | null;
}

export interface BlogPost {
    id: number;
    title: string;
    content: string;
    image: string | null;
    author: Author;
    pub_date: string;
    tags: { name: string; color: string }[];
    likes_count: number;
    is_liked: boolean;
    description?: string;
}

interface ReportReason {
    id: number;
    name: string;
}

interface BlogPostDetailProps {
    post: BlogPost;
    comments?: any[];
    reportReasons?: ReportReason[];
}

export default function BlogPostDetail({ post, comments = [], reportReasons = [] }: BlogPostDetailProps) {
    const navigate = useNavigate();
    const { user, isAuthenticated } = React.useContext<UserContextType>(UserContext);
    const { deleteBlogPost } = useBlogPost();
    const [likesCount, setLikesCount] = React.useState(post.likes_count);
    const [isLiked, setIsLiked] = React.useState(post.is_liked);
    const [isLikePending, setIsLikePending] = React.useState(false);
    const likePending = React.useRef(false);
    const [isDeleting, setIsDeleting] = React.useState(false);

    React.useEffect(() => {
        setLikesCount(post.likes_count);
        setIsLiked(post.is_liked);
    }, [post.id, post.likes_count, post.is_liked]);
    
    // Report dialog state
    const [reportDialogOpen, setReportDialogOpen] = React.useState(false);
    const [selectedReason, setSelectedReason] = React.useState('');
    const [reportDescription, setReportDescription] = React.useState('');
    const report = useReportSubmission(() => {
        setReportDialogOpen(false);
        setSelectedReason('');
        setReportDescription('');
    });
    
    // Delete confirmation dialog state
    const [deleteDialogOpen, setDeleteDialogOpen] = React.useState(false);

    const handleShare = async () => {
        const url = window.location.href;
        try {
            if (navigator.share) {
                await navigator.share({
                    title: post.title,
                    text: 'Check out this blog post!',
                    url: url,
                });
            } else {
                await navigator.clipboard.writeText(url);
                showToastMessage('SHARE', 'COPY_SUCCESS');
            }
        } catch (error) {
            if (error instanceof Error && error.name !== 'AbortError') {
                await navigator.clipboard.writeText(url);
                showToastMessage('SHARE', 'COPY_SUCCESS');
            }
        }
    };

    const handleEdit = () => {
        navigate(`/blog/edit/${post.id}`);
    };

    const handleDeleteClick = () => {
        setDeleteDialogOpen(true);
    };

    const handleDeleteCancel = () => {
        setDeleteDialogOpen(false);
    };

    const handleDeleteConfirm = async () => {
        setDeleteDialogOpen(false);
        setIsDeleting(true);
        
        try {
            await deleteBlogPost(post.id);
            
            // Navigate to blog list on successful deletion
            navigate('/blog', {
                state: { redirectReason: ACTIONS.REDIRECT.POST_DELETED }
            });
            
            // Show success message
            toast.success(TOAST_MESSAGES.POST.DELETE_SUCCESS);
            
        } catch (error) {
            console.error('Error deleting post:', error);
            toast.error(TOAST_MESSAGES.POST.DELETE_ERROR);
        } finally {
            setIsDeleting(false);
        }
    };

    const handleLike = async () => {
        if (!isAuthenticated) {
            showToastMessage('AUTH', 'LOGIN_REQUIRED');
            return;
        }
        if (likePending.current) return;
        likePending.current = true;
        setIsLikePending(true);

        try {
            const response = await fetch(`/content/posts/${post.id}/like`, {
                method: isLiked ? 'DELETE' : 'PUT',
                credentials: 'same-origin',
            });
            if (!response.ok) throw new Error(`Like request failed (${response.status})`);
            const state: unknown = await response.json();
            if (!state || typeof state !== 'object' ||
                typeof (state as { likes_count?: unknown }).likes_count !== 'number' ||
                typeof (state as { is_liked?: unknown }).is_liked !== 'boolean') {
                throw new Error('Invalid like response');
            }
            setLikesCount((state as { likes_count: number }).likes_count);
            setIsLiked((state as { is_liked: boolean }).is_liked);
        } catch (error) {
            showToastMessage('POST', isLiked ? 'UNLIKE_ERROR' : 'LIKE_ERROR');
            console.error('Error toggling like:', error);
        } finally {
            likePending.current = false;
            setIsLikePending(false);
        }
    };

    const handleOpenReportDialog = () => {
        setReportDialogOpen(true);
    };

    const handleCloseReportDialog = () => {
        if (report.pending) return;
        setReportDialogOpen(false);
        setSelectedReason('');
        setReportDescription('');
        report.clearError();
    };

    const handleSubmitReport = () => {
        if (!selectedReason) return;
        report.submit('post', post.id, Number(selectedReason), reportDescription);
    };

    return (
        <Container maxWidth="md">
            <Paper elevation={0} sx={{ p: 3, my: 3 }}>
                <Typography 
                    variant="h1" 
                    component="h1" 
                    gutterBottom
                    sx={{ 
                        fontSize: { xs: '2rem', md: '2.5rem' },
                        fontWeight: 'bold',
                        mb: 3
                    }}
                >
                    {post.title}
                </Typography>
                
                <Box sx={{ 
                    display: 'flex', 
                    alignItems: 'center', 
                    mb: 3,
                    gap: 2
                }}>
                    <Link 
                        to={`/users/${post.author?.username}`}
                        style={{ 
                            textDecoration: 'none',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '16px'
                        }}
                    >
                        <Avatar 
                            src={post.author?.image || undefined}
                            alt={post.author?.username}
                            sx={{ 
                                width: 48, 
                                height: 48,
                                '&:hover': {
                                    opacity: 0.8
                                }
                            }}
                        />
                        <Box>
                            <Typography 
                                variant="subtitle1" 
                                fontWeight="medium"
                                sx={{ 
                                    color: 'text.primary',
                                    '&:hover': {
                                        color: 'primary.main'
                                    }
                                }}
                            >
                                {post.author?.username}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                                {new Date(post.pub_date).toLocaleDateString("en-US", {
                                    year: 'numeric',
                                    month: 'long',
                                    day: 'numeric',
                                    timeZone: "UTC"
                                })}
                            </Typography>
                        </Box>
                    </Link>
                </Box>

                {post.image && (
                    <Box component="img" src={post.image} alt={post.title}
                        sx={{ display: 'block', width: '100%', maxHeight: 560,
                            objectFit: 'contain', borderRadius: 1, mb: 3 }} />
                )}

                {post.tags && post.tags.length > 0 && (
                    <Box sx={{ mb: 3 }}>
                        {post.tags.map((tag) => (
                            <Chip
                                key={tag.name}
                                label={tag.name}
                                size="small"
                                variant="outlined"
                                sx={{ 
                                    mr: 1, 
                                    mb: 1,
                                    borderColor: tag.color,
                                    '&:hover': {
                                        backgroundColor: 'primary.light'
                                    }
                                }}
                            />
                        ))}
                    </Box>
                )}

                <Box sx={{ 
                    mb: 4,
                    '& img': {
                        maxWidth: '100%',
                        height: 'auto'
                    }
                }}>
                    <ReactMarkdown>{post.content}</ReactMarkdown>
                </Box>

                <Box sx={{ 
                    display: 'flex', 
                    justifyContent: 'space-between', 
                    alignItems: 'center',
                    borderTop: 1,
                    borderColor: 'divider',
                    pt: 2
                }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <IconButton
                            onClick={handleLike}
                            disabled={isLikePending}
                            aria-label={isLiked ? "Unlike post" : "Like post"}
                        >
                            <FavoriteIcon 
                                sx={{ 
                                    color: isLiked ? '#ff1744' : 'action.active',
                                    transition: 'color 0.2s ease-in-out'
                                }} 
                            />
                        </IconButton>
                        <Typography variant="body2" component="span">
                            {likesCount} {likesCount === 1 ? 'like' : 'likes'}
                        </Typography>
                        
                        <IconButton 
                            onClick={handleShare}
                            aria-label="Share post"
                            sx={{ ml: 1 }}
                        >
                            <ShareIcon />
                        </IconButton>
                        
                        {/* Report button - always show when authenticated */}
                        {isAuthenticated && (
                            <Tooltip title={user?.id === post.author?.id ? "You can't report your own post" : "Report post"}>
                                <span>
                                    <IconButton
                                        onClick={user?.id === post.author?.id ? undefined : handleOpenReportDialog}
                                        disabled={user?.id === post.author?.id}
                                        aria-label="Report post"
                                        sx={user?.id === post.author?.id ? {
                                            color: 'action.disabled',
                                            cursor: 'not-allowed'
                                        } : { color: 'warning.main' }}
                                    >
                                        <FlagIcon />
                                    </IconButton>
                                </span>
                            </Tooltip>
                        )}
                    </Box>

                    {isAuthenticated && (user?.id === post.author?.id || user?.is_staff) && (
                        <Box sx={{ display: 'flex', gap: 1 }}>
                            <IconButton
                                onClick={handleEdit}
                                color="primary"
                                aria-label="Edit post"
                            >
                                <EditIcon />
                            </IconButton>
                            <IconButton
                                onClick={handleDeleteClick}
                                color="error"
                                aria-label="Delete post"
                                disabled={isDeleting}
                            >
                                <DeleteIcon />
                            </IconButton>
                        </Box>
                    )}
                </Box>
            </Paper>

            <BlogPostComments
                postId={post.id}
                comments={comments}
                reportReasons={reportReasons}
            />

            {/* Report Dialog */}
            <Dialog open={reportDialogOpen} onClose={handleCloseReportDialog}>
                <DialogTitle>Report Post</DialogTitle>
                <DialogContent>
                    {report.error && <Alert severity="error" sx={{ mt: 1 }}>{report.error}</Alert>}
                    <FormControl fullWidth sx={{ mt: 2 }}>
                        <InputLabel>Reason</InputLabel>
                        <Select
                            value={selectedReason}
                            onChange={(e) => setSelectedReason(e.target.value)}
                            label="Reason"
                        >
                            {reportReasons.map((reason) => (
                                <MenuItem key={reason.id} value={reason.id}>
                                    {reason.name}
                                </MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                    <TextField
                        fullWidth
                        multiline
                        rows={3}
                        label="Additional Details (Optional)"
                        value={reportDescription}
                        onChange={(e) => setReportDescription(e.target.value)}
                        sx={{ mt: 2 }}
                    />
                    <Box sx={{ mt: 2, display: 'flex', justifyContent: 'flex-end' }}>
                        <Button onClick={handleCloseReportDialog} sx={{ mr: 1 }} disabled={report.pending}>
                            Cancel
                        </Button>
                        <Button
                            variant="contained"
                            onClick={handleSubmitReport}
                            disabled={!selectedReason || report.pending}
                        >
                            {report.pending ? 'Submitting...' : 'Submit Report'}
                        </Button>
                    </Box>
                </DialogContent>
            </Dialog>

            {/* Delete Confirmation Dialog */}
            <Dialog open={deleteDialogOpen} onClose={handleDeleteCancel}>
                <DialogTitle>Delete Post</DialogTitle>
                <DialogContent>
                    <Typography>
                        Are you sure you want to delete "{post.title}"? This action cannot be undone.
                    </Typography>
                </DialogContent>
                <DialogActions>
                    <Button onClick={handleDeleteCancel}>
                        Cancel
                    </Button>
                    <Button
                        onClick={handleDeleteConfirm}
                        color="error"
                        variant="contained"
                        disabled={isDeleting}
                    >
                        {isDeleting ? 'Deleting...' : 'Delete'}
                    </Button>
                </DialogActions>
            </Dialog>
        </Container>
    );
}

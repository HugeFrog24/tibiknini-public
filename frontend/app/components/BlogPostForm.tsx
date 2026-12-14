import React, { useContext, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { toast } from "react-toastify";
import slugify from "slugify";
import {
    Box,
    Button,
    Checkbox,
    FormControlLabel,
    TextField,
    Typography,
    styled,
    Alert,
    LinearProgress,
    Chip
} from '@mui/material';
import SaveIcon from '@mui/icons-material/Save';
import CancelIcon from '@mui/icons-material/Cancel';
import HourglassEmptyIcon from '@mui/icons-material/HourglassEmpty';

import UserContext from "../contexts/UserContext";
import { useBlogPost, type BlogPost, type BlogPostInput } from "../hooks/useBlogPost";
import { TOAST_MESSAGES } from "../constants/toastMessages";

interface BlogPostFormProps {
    previousPath?: string;
    initialPost?: BlogPost;
}

function editorColor(value: string | null | undefined) {
    if (value && /^#[0-9a-f]{6}$/i.test(value)) return value;
    if (value && /^#[0-9a-f]{3}$/i.test(value)) {
        return `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`;
    }
    return '#FFFFFF';
}

const StyledBox = styled(Box)(({ theme }) => ({
    '& .MuiTextField-root': {
        marginBottom: theme.spacing(2),
    },
}));

const BlogPostForm: React.FC<BlogPostFormProps> = ({ previousPath, initialPost }) => {
    const navigate = useNavigate();
    const { fetchBlogPost, createBlogPost, updateBlogPost } = useBlogPost();
    const { postId } = useParams();
    const { user } = useContext(UserContext);

    const [post, setPost] = useState<BlogPost | null>(initialPost || null);
    const [isDraft, setIsDraft] = useState(initialPost?.is_draft ?? false);
    const [title, setTitle] = useState(initialPost?.title ?? "");
    const [content, setContent] = useState(initialPost?.content ?? "");
    const [tagsText, setTagsText] = useState(initialPost?.tags.map((tag) => tag.name).join(', ') ?? '');
    const [accentColor, setAccentColor] = useState(editorColor(initialPost?.accent_color));
    const [imageFile, setImageFile] = useState<File | null>(null);
    const [removeImage, setRemoveImage] = useState(false);
    const [imagePreview, setImagePreview] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [processingStatus, setProcessingStatus] = useState<string>('');

    const isAdminEditingOthersPost = Boolean(post && user?.is_staff && post.author.id !== user.id);

    const handleToggleDraft = () => setIsDraft(!isDraft);

    useEffect(() => {
        if (!imageFile) {
            setImagePreview(null);
            return;
        }
        const url = URL.createObjectURL(imageFile);
        setImagePreview(url);
        return () => URL.revokeObjectURL(url);
    }, [imageFile]);

    const chooseImage = (file: File | undefined) => {
        if (!file) return;
        if (file.size > 2 * 1024 * 1024 ||
            !['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type)) {
            toast.warning('Choose a JPEG, PNG, GIF or WebP image of at most 2 MB');
            return;
        }
        setImageFile(file);
        setRemoveImage(false);
    };

    const handleSave = async (isDraft: boolean) => {
        setIsSubmitting(true);
        setProcessingStatus('Validating...');

        if (!title.trim() || !content.trim()) {
            toast.warning(TOAST_MESSAGES.POST.VALIDATION_ERROR);
            setIsSubmitting(false);
            setProcessingStatus('');
            return;
        }

        const tags = [...new Set(tagsText.split(',').map((tag) => tag.trim().toLowerCase()).filter(Boolean))];
        if (tags.length > 20 || tags.some((tag) => !/^[a-z0-9]{1,50}$/.test(tag))) {
            toast.warning('Use at most 20 tags with letters and numbers only');
            setIsSubmitting(false);
            setProcessingStatus('');
            return;
        }

        const postData: BlogPostInput = {
            title: title,
            content: content,
            is_draft: isDraft,
            accent_color: accentColor,
            tags,
            imageFile,
            ...(removeImage ? { image_action: 'remove' as const } : {}),
        };

        try {
            if (!postId) {
                // Creating new post
                setProcessingStatus('Submitting post...');
                const completedPost = await createBlogPost(postData);
                
                const slug = slugify(completedPost.title, {
                    lower: true,
                    strict: true,
                    locale: 'vi',
                    trim: true
                });
                
                toast.success(TOAST_MESSAGES.POST.CREATE_SUCCESS);
                navigate(`/blog/posts/${completedPost.post_id}/${slug}`);
            } else {
                // Updating existing post
                setProcessingStatus('Submitting update...');
                const updatedPost = await updateBlogPost(Number(postId), postData);
                
                const slug = slugify(updatedPost.title, {
                    lower: true,
                    strict: true,
                    locale: 'vi',
                    trim: true
                });
                
                toast.success(TOAST_MESSAGES.POST.UPDATE_SUCCESS);
                navigate(`/blog/posts/${postId}/${slug}`);
            }
        } catch (error) {
            console.error("Error saving post:", error);
            const errorMessage = !postId ? TOAST_MESSAGES.POST.CREATE_ERROR : TOAST_MESSAGES.POST.UPDATE_ERROR;
            toast.error(error instanceof Error ? error.message : errorMessage);
        } finally {
            setIsSubmitting(false);
            setProcessingStatus('');
        }
    };

    const handleCancel = () => {
        if (previousPath) {
            navigate(previousPath);
        } else if (postId && post?.title) {
            const slug = slugify(post.title, {
                lower: true,
                strict: true,
                locale: 'vi',
                trim: true
            });
            navigate(`/blog/posts/${postId}/${slug}`);
        } else {
            navigate('/blog');
        }
    };

    useEffect(() => {
        const fetchPostForEditing = async () => {
            if (postId && !initialPost) {
                try {
                    const fetchedPost = await fetchBlogPost(postId);
                    setPost(fetchedPost);
                    setTitle(fetchedPost.title);
                    setContent(fetchedPost.content);
                    setIsDraft(fetchedPost.is_draft ?? false);
                    setTagsText(fetchedPost.tags.map((tag) => tag.name).join(', '));
                    setAccentColor(editorColor(fetchedPost.accent_color));
                    setImageFile(null);
                    setRemoveImage(false);
                } catch (error) {
                    console.error("Failed to fetch post for editing:", error);
                    toast.error(TOAST_MESSAGES.POST.LOAD_ERROR);
                }
            }
        };

        fetchPostForEditing();
    }, [postId, fetchBlogPost, initialPost]);

    return (
        <StyledBox>
            <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' },
                justifyContent: 'space-between', alignItems: { xs: 'stretch', sm: 'center' },
                gap: 1, mb: 2 }}>
                <Typography variant="h5" sx={{ fontWeight: 'bold' }}>
                    {initialPost ? "Edit Post" : "New Post"}
                </Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1,
                    justifyContent: { xs: 'flex-start', sm: 'flex-end' } }}>
                    <FormControlLabel
                        sx={{ ml: 0 }}
                        control={
                            <Checkbox
                                checked={isDraft}
                                onChange={handleToggleDraft}
                                color="primary"
                                disabled={isSubmitting}
                            />
                        }
                        label="Draft"
                    />
                    <Button
                        variant={isSubmitting ? 'text' : 'contained'}
                        color="primary"
                        startIcon={isSubmitting ? <HourglassEmptyIcon /> : <SaveIcon />}
                        onClick={() => handleSave(isDraft)}
                        disabled={isSubmitting}
                    >
                        {isSubmitting ? 'Processing...' : 'Save'}
                    </Button>
                    <Button
                        variant="outlined"
                        color="secondary"
                        startIcon={<CancelIcon />}
                        onClick={handleCancel}
                        disabled={isSubmitting}
                    >
                        Cancel
                    </Button>
                </Box>
            </Box>
            
            {/* Processing Status */}
            {isSubmitting && (
                <Box sx={{ mb: 2 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                        <Chip
                            label={processingStatus || 'Processing...'}
                            color="primary"
                            variant="outlined"
                            size="small"
                        />
                    </Box>
                    <LinearProgress />
                </Box>
            )}
            
            {isAdminEditingOthersPost && (
                <Alert
                    severity="warning"
                    sx={{ mb: 2 }}
                >
                    You are editing {post?.author?.username}'s post as an administrator
                </Alert>
            )}
            
            <TextField
                label="Title"
                fullWidth
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                disabled={isSubmitting}
            />
            <TextField
                label="Content"
                fullWidth
                multiline
                rows={15}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                disabled={isSubmitting}
            />
            <TextField
                label="Tags"
                fullWidth
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                helperText="Separate tags with commas. New tags are created when you save."
                disabled={isSubmitting}
            />
            {[...new Map(tagsText.split(',').map((tag) => tag.trim()).filter(Boolean)
                .map((tag) => [tag.toLowerCase(), tag] as const)).values()].map((tag) => (
                <Chip key={tag.toLowerCase()} label={tag} size="small" sx={{ mr: 1, mb: 2 }} />
            ))}
            <TextField
                label="Accent color"
                type="color"
                sx={{ width: 180 }}
                value={accentColor}
                onChange={(e) => setAccentColor(e.target.value)}
                disabled={isSubmitting}
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'aria-label': 'Accent color' } }}
            />
            <Box sx={{ mb: 2 }}>
                <Typography variant="subtitle1" sx={{ mb: 1 }}>Cover image</Typography>
                <input
                    type="file"
                    accept="image/jpeg,image/png,image/gif,image/webp"
                    aria-label="Cover image"
                    disabled={isSubmitting}
                    onChange={(event) => {
                        chooseImage(event.target.files?.[0]);
                        event.target.value = '';
                    }}
                />
                <Typography variant="caption" display="block">
                    JPEG, PNG, GIF or WebP, up to 2 MB. Saved as a JPEG cover image.
                </Typography>
                {(imagePreview || (!removeImage && post?.image)) && (
                    <Box component="img" src={imagePreview || post?.image || undefined}
                        alt="Cover preview" sx={{ display: 'block', maxWidth: '100%', maxHeight: 300, mt: 1 }} />
                )}
                {(imageFile || (!removeImage && post?.image)) && (
                    <Button variant="outlined" onClick={() => { setImageFile(null); setRemoveImage(true); }}
                        disabled={isSubmitting} sx={{ mt: 1 }}>Remove image</Button>
                )}
            </Box>
        </StyledBox>
    );
};

export default BlogPostForm;

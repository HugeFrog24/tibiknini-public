import { useRef } from 'react';

interface Tag {
    name: string;
    color: string;
}

interface BlogPost {
    id: number;
    title: string;
    content: string;
    is_draft: boolean;
    pub_date: string;
    image: string | null;
    tags: Tag[];
    likes_count: number;
    is_liked: boolean;
    accent_color: string | null;
    author: {
        id: number;
        username: string;
        image: string | null;
        is_staff: boolean;
        bio: string;
    };
}

interface BlogPostInput {
    title: string;
    content: string;
    is_draft: boolean;
    accent_color: string;
    tags: string[];
    imageFile?: File | null;
    image_action?: 'remove';
}

interface PostWriteResult {
    success: boolean;
    post_id: number;
    title: string;
    is_draft?: boolean;
    hidden?: boolean;
    created_at?: string;
    updated_at?: string;
    deleted_at?: string;
}

async function writePost(path: string, method: string, input?: BlogPostInput, key?: string): Promise<PostWriteResult> {
    const fields = input ? {
        title: input.title, content: input.content, is_draft: input.is_draft,
        accent_color: input.accent_color, tags: input.tags,
        ...(input.image_action ? { image_action: input.image_action } : {}),
    } : undefined;
    let body: BodyInit | undefined;
    if (input?.imageFile) {
        const form = new FormData();
        form.set('title', input.title);
        form.set('content', input.content);
        form.set('is_draft', String(input.is_draft));
        form.set('accent_color', input.accent_color);
        form.set('tags', JSON.stringify(input.tags));
        form.set('image', input.imageFile);
        body = form;
    } else if (fields) body = JSON.stringify(fields);
    const response = await fetch(path, {
        method,
        credentials: 'same-origin',
        headers: {
            ...(input && !input.imageFile ? { 'Content-Type': 'application/json' } : {}),
            ...(key ? { 'Idempotency-Key': key } : {}),
        },
        body,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || data?.status !== 'completed' || !data.result?.success) {
        const detail = data && typeof data === 'object' &&
            Object.values(data).filter((value) => typeof value === 'string').join('; ');
        throw new Error(detail || `Post write failed (${response.status})`);
    }
    return data.result;
}

export const useBlogPost = () => {
    const createAttempt = useRef<{ fingerprint: string; imageFile: File | null; key: string } | null>(null);
    const fetchBlogPost = async (id: string | number): Promise<BlogPost> => {
        const response = await fetch(`/content/posts/${id}`, { credentials: 'same-origin' });
        if (!response.ok) throw new Error(`Failed to load post (${response.status})`);
        return response.json();
    };

    return {
        fetchBlogPost,
        createBlogPost: async (post: BlogPostInput) => {
            const { imageFile, ...fields } = post;
            const fingerprint = JSON.stringify(fields);
            if (createAttempt.current?.fingerprint !== fingerprint ||
                createAttempt.current?.imageFile !== (imageFile || null)) {
                createAttempt.current = { fingerprint, imageFile: imageFile || null, key: crypto.randomUUID() };
            }
            const attempt = createAttempt.current;
            const result = await writePost('/content/posts', 'POST', post, attempt.key);
            if (createAttempt.current === attempt) createAttempt.current = null;
            return result;
        },
        updateBlogPost: (id: number, post: BlogPostInput) => writePost(`/content/posts/${id}`, 'PUT', post),
        deleteBlogPost: (id: number) => writePost(`/content/posts/${id}`, 'DELETE'),
    };
};

export type { BlogPost, BlogPostInput, PostWriteResult, Tag };

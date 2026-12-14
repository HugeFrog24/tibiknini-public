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
    const response = await fetch(path, {
        method,
        credentials: 'same-origin',
        headers: {
            ...(input ? { 'Content-Type': 'application/json' } : {}),
            ...(key ? { 'Idempotency-Key': key } : {}),
        },
        body: input ? JSON.stringify(input) : undefined,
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
    const createAttempt = useRef<{ fingerprint: string; key: string } | null>(null);
    const fetchBlogPost = async (id: string | number): Promise<BlogPost> => {
        const response = await fetch(`/content/posts/${id}`, { credentials: 'same-origin' });
        if (!response.ok) throw new Error(`Failed to load post (${response.status})`);
        return response.json();
    };

    return {
        fetchBlogPost,
        createBlogPost: async (post: BlogPostInput) => {
            const fingerprint = JSON.stringify(post);
            if (createAttempt.current?.fingerprint !== fingerprint) {
                createAttempt.current = { fingerprint, key: crypto.randomUUID() };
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

import { getCurrentUserProfile } from "../auth/current-profile.server";
import { getPostById, listPublishedPosts } from "../content/posts.server";

export async function fetchAuthenticatedUser(request: Request) {
  // Anonymous page views should not call the protected profile API.
  if (!/(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/.test(request.headers.get('Cookie') || '')) {
    return null;
  }
  return getCurrentUserProfile(request);
}

export async function fetchPublicBlogPosts(page?: number, request?: Request) {
  return listPublishedPosts(page, undefined, request);
}

export async function fetchPublicBlogPost(postId: string, request?: Request) {
  return getPostById(postId, request);
}

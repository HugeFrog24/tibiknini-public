import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { runInNewContext } from "node:vm";
import { enqueueMail, siteTitle } from "../mail/outbox.server";

type BadWord = {
  word: string;
  severity: "low" | "medium" | "high" | "critical";
  is_regex: boolean;
  description: string;
};

type Flag = {
  word: string;
  severity: BadWord["severity"];
  matches: string[];
  match_count: number;
  score_contribution: number;
  is_regex: boolean;
  description: string;
};

const SCORES = { low: 10, medium: 25, high: 50, critical: 100 };

export class ModerationRuleError extends Error {
  constructor() {
    super("A moderation rule could not be applied. Save as a draft or ask site staff to review moderation rules.");
  }
}

function summary(flags: Flag[], score: number, severity: BadWord["severity"] | null) {
  if (!flags.length) return "Content appears clean - no inappropriate material detected.";
  const concern = {
    low: "minor issues", medium: "moderate concerns",
    high: "serious violations", critical: "critical violations",
  }[severity || "low"];
  if (score >= 75) return `Content flagged for automatic hiding - ${flags.length} violations detected with ${concern}.`;
  if (score >= 50) return `Content requires review - ${flags.length} violations detected with ${concern}.`;
  if (score >= 25) return `Content flagged for attention - ${flags.length} potential issues detected.`;
  return `Content has minor flags - ${flags.length} low-severity issues detected.`;
}

export function analyzeContent(content: string, rules: BadWord[]) {
  const flags: Flag[] = [];
  let score = 0;
  let maximum: BadWord["severity"] | null = null;
  for (const rule of rules) {
    if (!(rule.severity in SCORES)) continue;
    try {
      // Literal rules use Unicode word boundaries. Regex rules are authored by staff.
      const pattern = rule.is_regex ? rule.word :
        `(?<![\\p{L}\\p{N}_])${rule.word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`;
      // The timeout bounds backtracking in staff-configured regex rules. No
      // asynchronous callbacks or application objects are exposed to the VM.
      const matches = runInNewContext(
        "Array.from(source.matchAll(new RegExp(expression, 'giu')), match => match[0])",
        { source: content, expression: pattern }, { timeout: 250 },
      ) as string[];
      if (!matches.length) continue;
      const contribution = SCORES[rule.severity] * Math.min(matches.length, 3);
      score += contribution;
      if (!maximum || SCORES[rule.severity] > SCORES[maximum]) maximum = rule.severity;
      flags.push({
        word: rule.word, severity: rule.severity, matches,
        match_count: matches.length, score_contribution: contribution,
        is_regex: rule.is_regex, description: rule.description,
      });
    } catch (error) {
      // Publishing without applying every active rule would silently bypass moderation.
      console.error("Invalid active moderation pattern", rule.word, error);
      throw new ModerationRuleError();
    }
  }
  score = Math.min(score, 100);
  const autoHide = maximum === "critical" || score >= 75;
  return {
    flagged_words: flags, severity_score: score, max_severity: maximum,
    content_length: [...content].length, flagged_word_count: flags.length,
    action_required: score >= 25 || maximum === "high" || maximum === "critical",
    auto_hide: autoHide, analysis_summary: summary(flags, score, maximum),
  };
}

export async function analyzePublishedPost(client: PoolClient, post: {
  id: number; title: string; content: string;
}) {
  const types = await client.query<{ id: number }>(`
    SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'blogpost' LIMIT 1
  `);
  if (!types.rowCount) throw new Error("Blog post content type is missing");
  // Rule edits take ROW EXCLUSIVE locks. Hold a conflicting SHARE lock through
  // commit so every published version uses either the old or the new rule set.
  await client.query("LOCK TABLE moderation_badword IN SHARE MODE");
  const rules = await client.query<BadWord>(`
    SELECT word, severity, is_regex, description FROM moderation_badword WHERE is_active = true
  `);
  const analysis = analyzeContent(`${post.title}\n\n${post.content}`, rules.rows);
  const typeId = types.rows[0].id;
  const existing = await client.query<{ id: number }>(`
    SELECT id FROM moderation_contentanalysisresult
    WHERE content_type_id = $1 AND object_id = $2 ORDER BY id LIMIT 1 FOR UPDATE
  `, [typeId, post.id]);
  if (existing.rowCount) {
    await client.query(`
      UPDATE moderation_contentanalysisresult SET
        flagged_words = $2::jsonb, severity_score = $3, max_severity = $4,
        content_length = $5, action_required = $6, auto_hidden = $7,
        action_taken = action_taken OR $7
      WHERE id = $1
    `, [existing.rows[0].id, JSON.stringify(analysis.flagged_words), analysis.severity_score,
      analysis.max_severity, analysis.content_length, analysis.action_required, analysis.auto_hide]);
  } else {
    await client.query(`
      INSERT INTO moderation_contentanalysisresult
        (content_type_id, object_id, flagged_words, severity_score, max_severity,
         analyzed_at, content_length, language_detected, action_required, action_taken, auto_hidden)
      VALUES ($1, $2, $3::jsonb, $4, $5, now(), $6, '', $7, $8, $8)
    `, [typeId, post.id, JSON.stringify(analysis.flagged_words), analysis.severity_score,
      analysis.max_severity, analysis.content_length, analysis.action_required, analysis.auto_hide]);
  }
  if (analysis.auto_hide) {
    await client.query("UPDATE blog_blogpost SET hidden = true WHERE id = $1", [post.id]);
  }
  return analysis;
}

export async function analyzeComment(client: PoolClient, comment: {
  id: number; content: string;
}) {
  const types = await client.query<{ id: number }>(`
    SELECT id FROM django_content_type WHERE app_label = 'blog' AND model = 'comment' LIMIT 1
  `);
  if (!types.rowCount) throw new Error("Comment content type is missing");
  // Rule changes and the visible comment commit cannot interleave.
  await client.query("LOCK TABLE moderation_badword IN SHARE MODE");
  const rules = await client.query<BadWord>(`
    SELECT word, severity, is_regex, description FROM moderation_badword WHERE is_active = true
  `);
  const analysis = analyzeContent(comment.content, rules.rows);
  const typeId = types.rows[0].id;
  const existing = await client.query<{ id: number }>(`
    SELECT id FROM moderation_contentanalysisresult
    WHERE content_type_id = $1 AND object_id = $2 ORDER BY id LIMIT 1 FOR UPDATE
  `, [typeId, comment.id]);
  if (existing.rowCount) {
    await client.query(`
      UPDATE moderation_contentanalysisresult SET
        flagged_words = $2::jsonb, severity_score = $3, max_severity = $4,
        content_length = $5, action_required = $6, auto_hidden = $7,
        action_taken = action_taken OR $7, analyzed_at = now()
      WHERE id = $1
    `, [existing.rows[0].id, JSON.stringify(analysis.flagged_words), analysis.severity_score,
      analysis.max_severity, analysis.content_length, analysis.action_required, analysis.auto_hide]);
  } else {
    await client.query(`
      INSERT INTO moderation_contentanalysisresult
        (content_type_id, object_id, flagged_words, severity_score, max_severity,
         analyzed_at, content_length, language_detected, action_required, action_taken, auto_hidden)
      VALUES ($1, $2, $3::jsonb, $4, $5, now(), $6, '', $7, $8, $8)
    `, [typeId, comment.id, JSON.stringify(analysis.flagged_words), analysis.severity_score,
      analysis.max_severity, analysis.content_length, analysis.action_required, analysis.auto_hide]);
  }
  if (analysis.auto_hide) {
    await client.query("UPDATE blog_comment SET hidden = true WHERE id = $1", [comment.id]);
  }
  return { ...analysis, content_type_id: typeId };
}

export async function enqueueAutoHideNotice(client: PoolClient, postId: number, notice: {
  userId: number;
  email: string;
  title: string;
  moderation: ReturnType<typeof analyzeContent>;
}) {
  if (!notice.email) return;
  await enqueueMail(client, {
    key: `auto-hide:post:${postId}:${randomUUID()}`, to: notice.email,
    recipientUserId: notice.userId,
    subject: `Content Automatically Hidden - ${await siteTitle(client)}`,
    body: `Your blog post "${notice.title}" was automatically hidden.\n\n` +
      `${notice.moderation.analysis_summary}\n\n` +
      `Severity: ${notice.moderation.max_severity || "none"} (${notice.moderation.severity_score}/100).\n` +
      `Please review your post or contact the site staff.`,
  });
}

export async function enqueueCommentAutoHideNotice(client: PoolClient, notice: {
  userId: number;
  email: string;
  commentId: number;
  moderation: ReturnType<typeof analyzeContent>;
}) {
  if (!notice.email) return;
  await enqueueMail(client, {
    key: `auto-hide:comment:${notice.commentId}:${randomUUID()}`, to: notice.email,
    recipientUserId: notice.userId,
    subject: `Comment Automatically Hidden - ${await siteTitle(client)}`,
    body: `Your comment #${notice.commentId} was automatically hidden.\n\n` +
      `${notice.moderation.analysis_summary}\n\n` +
      `Severity: ${notice.moderation.max_severity || "none"} (${notice.moderation.severity_score}/100).`,
  });
}

import type { PoolClient } from "pg";
import nodemailer from "nodemailer";
import { runInNewContext } from "node:vm";
import { getReadyAuth } from "../auth/auth.server";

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

export async function sendAutoHideNotice(notice: {
  email: string;
  title: string;
  moderation: ReturnType<typeof analyzeContent>;
}) {
  if (!notice.email) return;
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query(`
    SELECT host, port, username, password, use_tls, from_email
    FROM core_smtpsettings LIMIT 1
  `);
  const smtp = rows[0];
  if (!smtp?.host || !smtp?.from_email) return;
  const site = await pool.query<{ site_title: string }>("SELECT site_title FROM core_siteinfo LIMIT 1");
  const siteName = site.rows[0]?.site_title || "Our Platform";
  const transport = nodemailer.createTransport({
    host: smtp.host, port: smtp.port, secure: smtp.port === 465,
    requireTLS: smtp.use_tls && smtp.port !== 465,
    ignoreTLS: !smtp.use_tls,
    auth: smtp.username ? { user: smtp.username, pass: smtp.password } : undefined,
  });
  await transport.sendMail({
    from: smtp.from_email, to: notice.email,
    subject: `Content Automatically Hidden - ${siteName}`,
    text: `Your blog post "${notice.title}" was automatically hidden.\n\n` +
      `${notice.moderation.analysis_summary}\n\n` +
      `Severity: ${notice.moderation.max_severity || "none"} (${notice.moderation.severity_score}/100).\n` +
      `Please review your post or contact the site staff.`,
  });
}

export async function sendCommentAutoHideNotice(notice: {
  email: string;
  commentId: number;
  moderation: ReturnType<typeof analyzeContent>;
}) {
  if (!notice.email) return;
  const { pool } = await getReadyAuth();
  const { rows } = await pool.query(`
    SELECT host, port, username, password, use_tls, from_email
    FROM core_smtpsettings LIMIT 1
  `);
  const smtp = rows[0];
  if (!smtp?.host || !smtp?.from_email) return;
  const site = await pool.query<{ site_title: string }>("SELECT site_title FROM core_siteinfo LIMIT 1");
  const siteName = site.rows[0]?.site_title || "Our Platform";
  const transport = nodemailer.createTransport({
    host: smtp.host, port: smtp.port, secure: smtp.port === 465,
    requireTLS: smtp.use_tls && smtp.port !== 465,
    ignoreTLS: !smtp.use_tls,
    auth: smtp.username ? { user: smtp.username, pass: smtp.password } : undefined,
  });
  await transport.sendMail({
    from: smtp.from_email, to: notice.email,
    subject: `Comment Automatically Hidden - ${siteName}`,
    text: `Your comment #${notice.commentId} was automatically hidden.\n\n` +
      `${notice.moderation.analysis_summary}\n\n` +
      `Severity: ${notice.moderation.max_severity || "none"} (${notice.moderation.severity_score}/100).`,
  });
}

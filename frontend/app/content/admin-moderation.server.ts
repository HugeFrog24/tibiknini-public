import type { PoolClient } from "pg";
import { adminTransaction, lockSuperuser, logAdminChange, superuserAccount } from "./admin-access.server";
import { analyzeContent, analyzePublishedPost, ModerationRuleError } from "./moderation.server";
import { dbId } from "./posts.server";
import defaultRulesSource from "../setup/fixtures/default_bad_words.json?raw";

const PAGE_SIZE = 25;

export class AdminRuleInputError extends Error {
  constructor(public fields: Record<string, string>, public status = 400) {
    super("Invalid moderation rule");
  }
}

function parseId(raw: string, label: string) {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Response(`${label} not found`, { status: 404 });
  }
  return Number(raw);
}

export async function listAdminRules(request: Request, page: number, search: string) {
  const account = await superuserAccount(request);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) throw new Response("Page not found", { status: 404 });
  if ([...search].length > 100) throw new Response("Search is too long", { status: 400 });
  return adminTransaction(async (client) => {
    await lockSuperuser(client, account.id);
    const counted = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM moderation_badword WHERE ($1 = '' OR word ILIKE '%' || $1 || '%')", [search]);
    const count = counted.rows[0].count;
    const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));
    if (page > pageCount) throw new Response("Page not found", { status: 404 });
    const { rows } = await client.query<{
      id: string; word: string; severity: string; is_regex: boolean;
      is_active: boolean; description: string; last_modified_at: Date;
    }>(`SELECT id, word, severity, is_regex, is_active, description, last_modified_at
      FROM moderation_badword WHERE ($1 = '' OR word ILIKE '%' || $1 || '%')
      ORDER BY word, id LIMIT $2 OFFSET $3`, [search, PAGE_SIZE, (page - 1) * PAGE_SIZE]);
    return { count, page, page_count: pageCount, search,
      rules: rows.map((row) => ({ ...row, id: dbId(row.id),
        last_modified_at: row.last_modified_at.toISOString() })) };
  });
}

function normalizeRule(input: Record<string, unknown>) {
  const fields: Record<string, string> = {};
  for (const key of Object.keys(input)) {
    if (!["word", "severity", "is_regex", "is_active", "description"].includes(key)) {
      fields[key] = "Field is not allowed";
    }
  }
  const word = typeof input.word === "string" ? input.word.trim() : "";
  const description = typeof input.description === "string" ? input.description.trim() : "";
  const severity = input.severity;
  if (!word || [...word].length > 100 || word.includes("\u0000")) fields.word = "Use 1–100 characters";
  if (!["low", "medium", "high", "critical"].includes(String(severity))) fields.severity = "Choose a severity";
  if (description.length > 2000 || description.includes("\u0000")) fields.description = "Keep the description under 2,000 characters";
  if (typeof input.is_regex !== "boolean") fields.is_regex = "Choose regex or literal";
  if (typeof input.is_active !== "boolean") fields.is_active = "Choose active or inactive";
  if (Object.keys(fields).length) throw new AdminRuleInputError(fields);
  const rule = { word, description, severity: severity as "low" | "medium" | "high" | "critical",
    is_regex: input.is_regex as boolean, is_active: input.is_active as boolean };
  if (rule.is_active) {
    try {
      analyzeContent("Moderation rule probe", [rule]);
      analyzeContent(`${"a".repeat(1024)}!`, [rule]);
    } catch (error) {
      if (error instanceof ModerationRuleError) throw new AdminRuleInputError({ word: "Rule cannot run safely; save inactive or revise it" });
      throw error;
    }
  }
  return rule;
}

async function lockRuleName(client: PoolClient, word: string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('bad-word'), hashtext($1))", [word.toLowerCase()]);
}

export async function saveAdminRule(request: Request, input: Record<string, unknown>, rawId?: string) {
  const account = await superuserAccount(request);
  const id = rawId === undefined ? null : parseId(rawId, "Rule");
  const values = normalizeRule(input);
  return adminTransaction(async (client) => {
    await lockSuperuser(client, account.id);
    const preview = id === null ? null : await client.query<{ word: string }>(
      "SELECT word FROM moderation_badword WHERE id = $1", [id]);
    if (id !== null && !preview?.rows[0]) throw new Response("Rule not found", { status: 404 });
    const oldWord = preview?.rows[0]?.word.toLowerCase();
    for (const word of [...new Set([oldWord, values.word.toLowerCase()].filter((item): item is string => !!item))].sort()) {
      await lockRuleName(client, word);
    }
    const existing = id === null ? null : await client.query<{
      word: string; severity: string; is_regex: boolean; is_active: boolean; description: string;
    }>("SELECT word, severity, is_regex, is_active, description FROM moderation_badword WHERE id = $1 FOR UPDATE", [id]);
    if (id !== null && !existing?.rows[0]) throw new Response("Rule not found", { status: 404 });
    if (id !== null && existing!.rows[0].word.toLowerCase() !== oldWord) {
      throw new AdminRuleInputError({ word: "Rule changed; reload before saving" }, 409);
    }
    const duplicate = await client.query<{ id: string }>(
      "SELECT id FROM moderation_badword WHERE lower(word) = lower($1) AND ($2::bigint IS NULL OR id <> $2) LIMIT 1",
      [values.word, id]);
    if (duplicate.rows[0]) throw new AdminRuleInputError({ word: "Rule already exists" }, 409);
    if (id === null) {
      const inserted = await client.query<{ id: string }>(`
        INSERT INTO moderation_badword
          (word, severity, is_active, is_regex, description,
           created_at, last_modified_at, created_by_id, last_modified_by_id)
        VALUES ($1, $2, $3, $4, $5, now(), now(), $6, $6) RETURNING id`,
      [values.word, values.severity, values.is_active, values.is_regex, values.description, account.id]);
      const newId = dbId(inserted.rows[0].id);
      await logAdminChange(client, account.id, "moderation", "badword", newId, values.word, 1, "Created moderation rule");
      return { id: newId, created: true };
    }
    const old = existing!.rows[0];
    if (old.word === values.word && old.severity === values.severity &&
        old.is_regex === values.is_regex && old.is_active === values.is_active &&
        old.description === values.description) return { id, created: false, unchanged: true };
    await client.query(`UPDATE moderation_badword SET word = $2, severity = $3,
      is_active = $4, is_regex = $5, description = $6,
      last_modified_at = now(), last_modified_by_id = $7 WHERE id = $1`,
    [id, values.word, values.severity, values.is_active, values.is_regex, values.description, account.id]);
    await logAdminChange(client, account.id, "moderation", "badword", id, values.word, 2,
      `Changed rule; active ${old.is_active} → ${values.is_active}`);
    return { id, created: false };
  });
}

export async function importDefaultAdminRules(request: Request) {
  const account = await superuserAccount(request);
  const source = JSON.parse(defaultRulesSource) as Array<{ model: string; fields: Record<string, unknown> }>;
  const rules = source.map((entry) => {
    if (entry.model !== "moderation.badword") throw new Error("Unexpected default rule model");
    return normalizeRule({
      word: entry.fields.word, severity: entry.fields.severity,
      is_active: entry.fields.is_active, is_regex: entry.fields.is_regex,
      description: entry.fields.description,
    });
  });
  return adminTransaction(async (client) => {
    await lockSuperuser(client, account.id);
    // Default imports do not modify existing rules, including restored ones.
    await client.query("LOCK TABLE moderation_badword IN SHARE ROW EXCLUSIVE MODE");
    let imported = 0;
    for (const rule of rules) {
      const existing = await client.query(
        "SELECT 1 FROM moderation_badword WHERE lower(word) = lower($1) LIMIT 1", [rule.word]);
      if (existing.rows[0]) continue;
      const inserted = await client.query<{ id: string }>(`
        INSERT INTO moderation_badword
          (word, severity, is_active, is_regex, description,
           created_at, last_modified_at, created_by_id, last_modified_by_id)
        VALUES ($1, $2, $3, $4, $5, now(), now(), $6, $6) RETURNING id`,
      [rule.word, rule.severity, rule.is_active, rule.is_regex, rule.description, account.id]);
      await logAdminChange(client, account.id, "moderation", "badword", dbId(inserted.rows[0].id),
        rule.word, 1, "Imported default moderation rule");
      imported++;
    }
    return { imported, skipped: rules.length - imported };
  });
}

export async function reanalyzeAdminPost(request: Request, rawId: string) {
  const account = await superuserAccount(request);
  const id = parseId(rawId, "Post");
  return adminTransaction(async (client) => {
    await lockSuperuser(client, account.id);
    const { rows } = await client.query<{ title: string; content: string; is_draft: boolean }>(
      "SELECT title, content, is_draft FROM blog_blogpost WHERE id = $1 FOR UPDATE", [id]);
    if (!rows[0]) throw new Response("Post not found", { status: 404 });
    if (rows[0].is_draft) throw new AdminRuleInputError({ post_id: "Publish the post before reanalysis" });
    const analysis = await analyzePublishedPost(client, { id, title: rows[0].title, content: rows[0].content });
    await logAdminChange(client, account.id, "blog", "blogpost", id, rows[0].title, 2,
      `Reanalyzed post; score ${analysis.severity_score}; hidden ${analysis.auto_hide}`);
    return { id, score: analysis.severity_score, hidden: analysis.auto_hide };
  });
}

export async function reanalyzeAdminBatch(request: Request, rawAfter: string) {
  const account = await superuserAccount(request);
  const after = rawAfter === "0" ? 0 : parseId(rawAfter, "Cursor");
  return adminTransaction(async (client) => {
    await lockSuperuser(client, account.id);
    const { rows } = await client.query<{ id: string; title: string; content: string }>(`
      SELECT id, title, content FROM blog_blogpost WHERE is_draft = false AND id > $1
      ORDER BY id LIMIT 5 FOR UPDATE`, [after]);
    let hidden = 0;
    for (const row of rows) {
      const id = dbId(row.id);
      const analysis = await analyzePublishedPost(client, { id, title: row.title, content: row.content });
      if (analysis.auto_hide) hidden++;
      await logAdminChange(client, account.id, "blog", "blogpost", id, row.title, 2,
        `Reanalyzed post; score ${analysis.severity_score}; hidden ${analysis.auto_hide}`);
    }
    const nextAfter = rows.length ? dbId(rows[rows.length - 1].id) : after;
    const more = await client.query("SELECT 1 FROM blog_blogpost WHERE is_draft = false AND id > $1 LIMIT 1", [nextAfter]);
    return { processed: rows.length, hidden, next_after: more.rows[0] ? nextAfter : null };
  });
}

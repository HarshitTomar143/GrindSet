import { query } from "./db";

// Create the table on first use (non-destructive; survives question reseeds).
let ensured;
export function ensureTable() {
  if (!ensured) {
    ensured = query(`
      CREATE TABLE IF NOT EXISTS submissions (
        id            SERIAL PRIMARY KEY,
        name          TEXT NOT NULL,
        email         TEXT,
        section_id    TEXT, section_name   TEXT,
        group_id      TEXT, group_name     TEXT,
        subject_id    TEXT, subject_name   TEXT,
        mock_num      INT,
        total         INT,
        correct       INT,
        wrong         INT,
        skipped       INT,
        percentage    INT,
        duration_seconds INT,
        answers       JSONB,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `)
      .then(() =>
        query(
          "CREATE INDEX IF NOT EXISTS idx_submissions_created ON submissions (created_at DESC)"
        )
      )
      // The account that sat the paper; NULL for a candidate who was not signed in.
      .then(() => query("ALTER TABLE submissions ADD COLUMN IF NOT EXISTS user_id INT"))
      .then(() =>
        query("CREATE INDEX IF NOT EXISTS idx_submissions_user ON submissions (user_id, created_at DESC)")
      )
      // Everyone who sat one paper, for its rank list.
      .then(() =>
        query(
          "CREATE INDEX IF NOT EXISTS idx_submissions_paper ON submissions (section_id, subject_id, mock_num)"
        )
      );
  }
  return ensured;
}

export async function recordSubmission(d) {
  await ensureTable();
  const { rows } = await query(
    `INSERT INTO submissions
      (name, email, section_id, section_name, group_id, group_name,
       subject_id, subject_name, mock_num, total, correct, wrong, skipped,
       percentage, duration_seconds, answers, user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
     RETURNING id`,
    [
      d.name, d.email || null,
      d.sectionId, d.sectionName, d.groupId, d.groupName,
      d.subjectId, d.subjectName, d.mock,
      d.total, d.correct, d.wrong, d.skipped,
      d.percentage, d.duration, JSON.stringify(d.answers || {}),
      d.userId || null,
    ]
  );
  return rows[0].id;
}

/** A candidate's own scored papers, newest first, for their account page. */
export async function getUserSubmissions(userId, limit = 30) {
  await ensureTable();
  const { rows } = await query(
    `SELECT id, section_id, section_name, group_id, subject_id, subject_name,
            mock_num, total, correct, percentage, created_at
       FROM submissions
      WHERE user_id = $1
      ORDER BY created_at DESC
      LIMIT $2`,
    [userId, limit]
  );
  return rows;
}

/**
 * Where one saved result stands among everyone who has sat the same paper
 * (same section, topic and mock number).
 *
 * Each other candidate counts once, by their first attempt, so retakes made
 * after reading the answers do not crowd the table. The result being ranked
 * is compared as it is, even when it is the candidate's own retake. Equal
 * marks share a rank (3, 3, 5). A candidate is their account when signed in,
 * otherwise their email, otherwise their name.
 *
 * `marking` is { correct, wrong } marks per answer, or null to score by the
 * number correct. Marks are rounded to 2 decimals, as the report card shows
 * them, so a 1/3 penalty compares exactly.
 *
 * @returns {{ rank: number, outOf: number } | null}
 */
export async function getPaperRank(submissionId, marking) {
  await ensureTable();
  const perCorrect = marking ? marking.correct : 1;
  const perWrong = marking ? marking.wrong : 0;
  const { rows } = await query(
    `WITH me AS (
       SELECT section_id, subject_id, mock_num
         FROM submissions WHERE id = $1
     ),
     paper AS (
       SELECT s.id, s.created_at,
              ROUND((s.correct * $2::numeric - s.wrong * $3::numeric), 2) AS score,
              COALESCE('u:' || s.user_id::text,
                       'e:' || lower(NULLIF(trim(s.email), '')),
                       'n:' || lower(trim(s.name))) AS who
         FROM submissions s, me
        WHERE s.section_id = me.section_id
          AND s.subject_id IS NOT DISTINCT FROM me.subject_id
          AND s.mock_num = me.mock_num
     ),
     mine AS (SELECT who, score FROM paper WHERE id = $1),
     firsts AS (
       SELECT DISTINCT ON (who) who, score
         FROM paper
        ORDER BY who, created_at, id
     )
     SELECT 1 + count(f.who) FILTER (WHERE f.score > mine.score) AS rank,
            1 + count(f.who) AS out_of
       FROM mine
       LEFT JOIN firsts f ON f.who <> mine.who
      GROUP BY mine.who, mine.score`,
    [submissionId, perCorrect, perWrong]
  );
  if (!rows[0]) return null;
  return { rank: Number(rows[0].rank), outOf: Number(rows[0].out_of) };
}

export async function getSubmission(id) {
  await ensureTable();
  const { rows } = await query("SELECT * FROM submissions WHERE id = $1", [id]);
  return rows[0] || null;
}

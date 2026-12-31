# Workspace Writing & Publishing Rules

## Always Run `humanizer` on Published and Outgoing Copy
Before finalizing, committing, or sending any published or outgoing prose, you MUST read and apply the `humanizer` skill (`.agents/skills/humanizer/SKILL.md`).

This applies to:
- Website landing pages, marketing copy, case studies, blog posts, and about pages
- Google Business Profile, social bios, YouTube descriptions, and directory listings
- Outbound emails, pitches, proposals, and client-facing messages

Preserve all factual claims, numbers, URLs, and technical specifics while removing AI writing tells (not-X-but-Y contrasts, em-dash overuse, bold-label lists, staged openers, forced triads, stock AI vocabulary, and filler).

## Never Use Blockquotes for Copy-Pasteable Text
Do NOT format text intended for the user to copy and paste (drafted texts, emails, replies, instructions, social posts, prompts, or messages) using Markdown blockquotes (`>`).

- Terminal clients render `>` blockquotes with leading vertical bar/pipe characters (`│` / `|`) on every line, which breaks clean copy-paste.
- Output copy-pasteable text as plain, unquoted paragraphs (and avoid unnecessary inline backticks or Markdown decoration that would carry over into SMS/email).

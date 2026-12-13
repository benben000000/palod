import fs from 'node:fs';
import path from 'node:path';

export interface StaticHygieneViolation {
  rule: string;
  file: string;
  line: number;
  snippet: string;
}

const RAW_HTML_CONTROL_RE = /<(input|select|textarea|button|table)(?=[\s>/])/;
const UTC_DATE_SLICE_RE = /\.toISOString\(\)\.slice\(0,\s*10\)/;
const NEXT_PUBLIC_SECRET_RE =
  /NEXT_PUBLIC_(SUPABASE_SERVICE_ROLE_KEY|SUPABASE_DB_URL|GEMINI_API_KEY|PAYMONGO_SECRET_KEY|PAYMONGO_WEBHOOK_SECRET|CRON_SECRET)\b/;
const SPARKLES_RE = /<Sparkles\b|\bSparkles\b/;
const BANNED_HEX_RE = /(#F6F4EF|#C84B31|#F1EDE4|#1B6547|#144D36|#E5F2EC)\b/i;
const BANNED_NEON_TAILWIND_RE =
  /\b(teal|cyan|emerald|indigo|violet|purple)-(?:50|100|200|300|400|500|600|700|800|900|950)\b/;
const EMOJI_RE =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{270B}\u{270C}-\u{2712}\u{2715}-\u{27BF}\u{2B50}\u{2B55}]/u;
const PSEUDO_BRUTALIST_RE =
  /['">]\s*(?:\d+\s*\/\/|[A-Z][A-Z0-9\s]{1,20}\/\/|\/\/\s*[A-Z]{2,})/;
const JSX_PSEUDO_BRUTALIST_INLINE_RE =
  /(?<!=)>\s*[^<{;=()]*?(?:\d+\s*\/\/|[A-Z][A-Z0-9\s]{1,20}\/\/|\/\/\s*[A-Z]{2,})/;
const JSX_PSEUDO_BRUTALIST_MULTILINE_RE =
  /^\s*[^<{;=()]*?(?:\d+\s*\/\/|[A-Z][A-Z0-9\s]{1,20}\/\/|\/\/\s*[A-Z]{2,})/;
const BOXED_ALERT_ICON_RE = /<(CheckCircle2|AlertTriangle)(?=[\s>/])/;
const PILL_ROUNDED_RE = /\brounded-full\b/;
const PILL_BORDER_RE = /\bborder(?:-[^\s'"`}\)]+)?\b/;

function walkFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === '.git') {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

const REGEX_PREFIX_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'typeof',
  'void',
  'delete',
  'in',
  'instanceof',
  'new',
  'else',
  'yield',
  'await',
  'export',
  'default',
]);

function canStartRegexLiteral(lastSigChar: string, lastWord: string): boolean {
  if (lastWord && REGEX_PREFIX_KEYWORDS.has(lastWord)) {
    return true;
  }
  if (!lastSigChar) return true;
  return '(=,:;[!&|?{}~^+-*%<>'.includes(lastSigChar);
}

/**
 * Checks if `/` at `startIdx` begins a same-line regex literal `/pattern/flags`.
 * Returns the index immediately after the closing `/` (before flags), or -1 if not a regex literal.
 */
function findRegexLiteralEnd(source: string, startIdx: number): number {
  let i = startIdx + 1;
  let inCharClass = false;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\n' || ch === '\r') {
      return -1;
    }
    if (ch === '\\') {
      if (i + 1 >= source.length || source[i + 1] === '\n' || source[i + 1] === '\r') {
        return -1;
      }
      i += 2;
      continue;
    }
    if (ch === '[' && !inCharClass) {
      inCharClass = true;
      i += 1;
      continue;
    }
    if (ch === ']' && inCharClass) {
      inCharClass = false;
      i += 1;
      continue;
    }
    if (ch === '/' && !inCharClass) {
      return i + 1;
    }
    i += 1;
  }
  return -1;
}

/**
 * Strips TypeScript/JavaScript line & block comments while preserving string literals,
 * regex literals, and exact newline counts so reported line numbers match the original file.
 */
function stripTsCommentsPreserveLines(source: string): string {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let lastSigChar = '';
  let lastWord = '';
  let currentWord = '';

  const flushWord = () => {
    if (currentWord) {
      lastWord = currentWord;
      currentWord = '';
    }
  };

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1] ?? '';

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += '\n';
      } else {
        out += ' ';
      }
      i += 1;
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        out += '  ';
        i += 2;
      } else {
        out += ch === '\n' ? '\n' : ' ';
        i += 1;
      }
      continue;
    }

    if (inSingle) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") {
        inSingle = false;
        lastSigChar = "'";
        lastWord = '';
      }
      i += 1;
      continue;
    }

    if (inDouble) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') {
        inDouble = false;
        lastSigChar = '"';
        lastWord = '';
      }
      i += 1;
      continue;
    }

    if (inTemplate) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '`') {
        inTemplate = false;
        lastSigChar = '`';
        lastWord = '';
      }
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      flushWord();
      inLineComment = true;
      out += '  ';
      i += 2;
      continue;
    }

    if (ch === '/' && next === '*') {
      flushWord();
      inBlockComment = true;
      out += '  ';
      i += 2;
      continue;
    }

    const prevChar = i > 0 ? source[i - 1] : '';
    if (
      ch === '/' &&
      next !== '/' &&
      next !== '*' &&
      next !== '>' &&
      prevChar !== '<' &&
      canStartRegexLiteral(lastSigChar, lastWord)
    ) {
      const regexEnd = findRegexLiteralEnd(source, i);
      if (regexEnd > i) {
        out += source.slice(i, regexEnd);
        i = regexEnd;
        lastSigChar = '/';
        lastWord = '';
        currentWord = '';
        continue;
      }
    }

    if (/[A-Za-z0-9_$]/.test(ch)) {
      currentWord += ch;
      lastSigChar = ch;
    } else {
      flushWord();
      if (!/\s/.test(ch)) {
        lastSigChar = ch;
        lastWord = '';
      }
    }

    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;

    out += ch;
    i += 1;
  }

  return out;
}

function stripUrlProtocols(line: string): string {
  return line.replace(/\b(?:https?|wss?|file):\/\//gi, 'URL_PROTO ');
}

function hasUnquotedJsxPseudoBrutalist(rawLines: string[], idx: number): boolean {
  const raw = rawLines[idx] ?? '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
    return false;
  }

  const lineNoUrls = stripUrlProtocols(raw);
  if (JSX_PSEUDO_BRUTALIST_INLINE_RE.test(lineNoUrls)) {
    return true;
  }

  if (JSX_PSEUDO_BRUTALIST_MULTILINE_RE.test(lineNoUrls)) {
    if (/<\/[A-Za-z]/.test(lineNoUrls)) {
      return true;
    }
    let prevNonEmpty = '';
    for (let p = idx - 1; p >= 0; p -= 1) {
      const cand = rawLines[p].trim();
      if (cand) {
        prevNonEmpty = cand;
        break;
      }
    }
    let nextNonEmpty = '';
    for (let n = idx + 1; n < rawLines.length; n += 1) {
      const cand = rawLines[n].trim();
      if (cand) {
        nextNonEmpty = cand;
        break;
      }
    }
    const prevEndsJsxTag =
      prevNonEmpty.endsWith('>') && !prevNonEmpty.endsWith('=>') && !prevNonEmpty.endsWith('/>');
    const nextClosesJsxTag = nextNonEmpty.startsWith('</');
    if (prevEndsJsxTag || nextClosesJsxTag) {
      return true;
    }
  }

  return false;
}

function lineNumberAtIndex(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source[i] === '\n') line += 1;
  }
  return line;
}

function extractBalancedBlock(source: string, openIdx: number, openChar: string, closeChar: string): number {
  let depth = 0;
  let i = openIdx;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;

  while (i < source.length) {
    const ch = source[i];
    if (inSingle) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i += 1;
      continue;
    }
    if (inDouble) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      i += 1;
      continue;
    }
    if (inTemplate) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '`') inTemplate = false;
      i += 1;
      continue;
    }

    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;
    else if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return source.length;
}

function findPillBadgeViolationLines(stripped: string): Set<number> {
  const violationLines = new Set<number>();

  // 1. className="..." or className='...'
  const staticAttrRe = /\bclassName\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const match of stripped.matchAll(staticAttrRe)) {
    const content = match[1] ?? match[2] ?? '';
    if (PILL_ROUNDED_RE.test(content) && PILL_BORDER_RE.test(content)) {
      violationLines.add(lineNumberAtIndex(stripped, match.index ?? 0));
    }
  }

  // 2. className={...}
  const exprAttrRe = /\bclassName\s*=\s*\{/g;
  for (const match of stripped.matchAll(exprAttrRe)) {
    const startIdx = match.index ?? 0;
    const openIdx = startIdx + match[0].length - 1;
    const endIdx = extractBalancedBlock(stripped, openIdx, '{', '}');
    const block = stripped.slice(openIdx, endIdx);
    if (PILL_ROUNDED_RE.test(block) && PILL_BORDER_RE.test(block)) {
      violationLines.add(lineNumberAtIndex(stripped, startIdx));
    }
  }

  // 3. cva(...) or cn(...) across multiple lines
  const helperCallRe = /\b(?:cva|cn)\s*\(/g;
  for (const match of stripped.matchAll(helperCallRe)) {
    const startIdx = match.index ?? 0;
    const openIdx = startIdx + match[0].length - 1;
    const endIdx = extractBalancedBlock(stripped, openIdx, '(', ')');
    const block = stripped.slice(openIdx, endIdx);
    if (PILL_ROUNDED_RE.test(block) && PILL_BORDER_RE.test(block)) {
      violationLines.add(lineNumberAtIndex(stripped, startIdx));
    }
  }

  return violationLines;
}

function toPosixRel(repoRoot: string, fullPath: string): string {
  return path.relative(repoRoot, fullPath).split(path.sep).join('/');
}

export function runStaticHygieneChecks(repoRoot: string): StaticHygieneViolation[] {
  const violations: StaticHygieneViolation[] = [];
  const srcRoot = path.join(repoRoot, 'src');
  const srcFiles = walkFiles(srcRoot);

  // 1. Scan .env* files at repository root for NEXT_PUBLIC_ secret leaks
  if (fs.existsSync(repoRoot)) {
    for (const entry of fs.readdirSync(repoRoot, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.startsWith('.env')) {
        const fullPath = path.join(repoRoot, entry.name);
        const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/);
        lines.forEach((lineText, idx) => {
          if (NEXT_PUBLIC_SECRET_RE.test(lineText)) {
            violations.push({
              rule: 'NEXT_PUBLIC_SECRET_LEAK',
              file: entry.name,
              line: idx + 1,
              snippet: lineText.trim(),
            });
          }
        });
      }
    }
  }

  for (const fullPath of srcFiles) {
    const rel = toPosixRel(repoRoot, fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    const rawContent = fs.readFileSync(fullPath, 'utf8');
    const isCode = ext === '.ts' || ext === '.tsx';
    const isUiPrimitive = rel.startsWith('src/components/ui/');
    const stripped = isCode ? stripTsCommentsPreserveLines(rawContent) : rawContent;
    const rawLines = rawContent.split(/\r?\n/);
    const lines = stripped.split(/\r?\n/);

    // 2. Enforce `import 'server-only'` on line 1 of admin.ts & bouncer service-role helpers
    if (
      rel === 'src/lib/supabase/admin.ts' ||
      (rel.startsWith('src/lib/bouncer/') && stripped.includes('SUPABASE_SERVICE_ROLE_KEY'))
    ) {
      const firstLine = (rawLines[0] ?? '').trim();
      if (!/^import\s+['"]server-only['"]\s*;?$/.test(firstLine)) {
        violations.push({
          rule: 'MISSING_SERVER_ONLY',
          file: rel,
          line: 1,
          snippet: firstLine || '<empty>',
        });
      }
    }

    const pillViolationLines = ext === '.tsx' ? findPillBadgeViolationLines(stripped) : new Set<number>();

    lines.forEach((lineText, idx) => {
      const lineNum = idx + 1;
      const snippet = (rawLines[idx] ?? lineText).trim().slice(0, 160);

      // 3. Zero NEXT_PUBLIC_ secret leaks in src/
      if (NEXT_PUBLIC_SECRET_RE.test(lineText)) {
        violations.push({
          rule: 'NEXT_PUBLIC_SECRET_LEAK',
          file: rel,
          line: lineNum,
          snippet,
        });
      }

      if (!isCode) {
        if (BANNED_HEX_RE.test(lineText)) {
          violations.push({
            rule: 'ANTI_SLOP_HEX',
            file: rel,
            line: lineNum,
            snippet,
          });
        }
        return;
      }

      // 4. Zero raw HTML form/table controls outside src/components/ui/**
      if (ext === '.tsx' && !isUiPrimitive && RAW_HTML_CONTROL_RE.test(lineText)) {
        violations.push({
          rule: 'RAW_HTML_CONTROL',
          file: rel,
          line: lineNum,
          snippet,
        });
      }

      // 5. Zero UTC date slice bugs (.toISOString().slice(0, 10))
      if (UTC_DATE_SLICE_RE.test(lineText)) {
        violations.push({
          rule: 'UTC_DATE_SLICE',
          file: rel,
          line: lineNum,
          snippet,
        });
      }

      // 6. Anti-Slop UI checks
      if (SPARKLES_RE.test(lineText)) {
        violations.push({
          rule: 'ANTI_SLOP_SPARKLES',
          file: rel,
          line: lineNum,
          snippet,
        });
      }

      if (BANNED_HEX_RE.test(lineText)) {
        violations.push({
          rule: 'ANTI_SLOP_HEX',
          file: rel,
          line: lineNum,
          snippet,
        });
      }

      if (BANNED_NEON_TAILWIND_RE.test(lineText)) {
        violations.push({
          rule: 'ANTI_SLOP_NEON_TAILWIND',
          file: rel,
          line: lineNum,
          snippet,
        });
      }

      if (pillViolationLines.has(lineNum)) {
        violations.push({
          rule: 'ANTI_SLOP_PILL_BADGE',
          file: rel,
          line: lineNum,
          snippet,
        });
      }

      if (EMOJI_RE.test(lineText)) {
        violations.push({
          rule: 'ANTI_SLOP_EMOJI',
          file: rel,
          line: lineNum,
          snippet,
        });
      }

      if (
        ext === '.tsx' &&
        (PSEUDO_BRUTALIST_RE.test(lineText) || hasUnquotedJsxPseudoBrutalist(rawLines, idx))
      ) {
        violations.push({
          rule: 'ANTI_SLOP_PSEUDO_BRUTALIST',
          file: rel,
          line: lineNum,
          snippet,
        });
      }

      if (ext === '.tsx' && BOXED_ALERT_ICON_RE.test(lineText)) {
        violations.push({
          rule: 'ANTI_SLOP_BOXED_ICON',
          file: rel,
          line: lineNum,
          snippet,
        });
      }
    });
  }

  return violations;
}

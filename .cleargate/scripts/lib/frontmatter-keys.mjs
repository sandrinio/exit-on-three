/**
 * lib/frontmatter-keys.mjs — set or remove top-level frontmatter keys in place (BUG-160).
 * Same fence handling as close_sprint.mjs (locateFrontmatterFence, so a leading `<instructions>`
 * block is fine). Both return the new text, or null when the file has no readable frontmatter.
 */
import { locateFrontmatterFence } from '../assert_story_files.mjs';

function fence(raw) {
  try {
    return locateFrontmatterFence(raw) || null;
  } catch {
    return null;
  }
}

/** Set top-level keys (replace the line, else insert before the closing fence). Values are verbatim. */
export function setFrontmatterKeys(raw, kv) {
  const span = fence(raw);
  if (!span) return null;
  const eol = span.eol || '\n';
  let yaml = raw.slice(span.yamlStart, span.yamlEnd);
  for (const [k, v] of Object.entries(kv)) {
    const rx = new RegExp(`^${k}\\s*:.*$`, 'm');
    if (rx.test(yaml)) {
      yaml = yaml.replace(rx, `${k}: ${v}`);
    } else {
      const trail = /\s*$/.exec(yaml)?.[0] || eol;
      yaml = `${yaml.replace(/\s*$/, '')}${eol}${k}: ${v}${trail}`;
    }
  }
  return raw.slice(0, span.yamlStart) + yaml + raw.slice(span.yamlEnd);
}

/** Remove top-level key lines. Absent keys are a no-op. */
export function removeFrontmatterKeys(raw, keys) {
  const span = fence(raw);
  if (!span) return null;
  let yaml = raw.slice(span.yamlStart, span.yamlEnd);
  for (const k of keys) {
    yaml = yaml.replace(new RegExp(`^${k}\\s*:.*(\\r?\\n|$)`, 'm'), '');
  }
  return raw.slice(0, span.yamlStart) + yaml + raw.slice(span.yamlEnd);
}

/**
 * `owner/repo` from what the student typed: a short name, a full GitHub link,
 * a link with a trailing slash, or a link that ends in `.git`.
 */
export function repoName(value: string): string {
  const text = value
    .trim()
    .replace(/\s+/g, '')
    .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '')
  const match = /^([\w.-]+)\/([\w.-]+)$/.exec(text)
  return match ? `${match[1]}/${match[2]}` : ''
}

/** Each part is encoded, so a space or a `#` in a name still points at one file. */
function encodePath(value: string): string {
  return value
    .split('/')
    .filter((part) => part.length > 0)
    .map((part) => encodeURIComponent(part))
    .join('/')
}

/**
 * The raw link for one file in a public repo. With no branch, `HEAD` is the
 * repo's own default branch, so the caller does not have to know its name.
 */
export function rawFileUrl(repo: string, path: string, branch = ''): string {
  const ref = encodePath(branch.trim()) || 'HEAD'
  return `https://raw.githubusercontent.com/${repo}/${ref}/${encodePath(path)}`
}

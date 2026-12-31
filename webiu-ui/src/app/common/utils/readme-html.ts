const LINK_PROTOCOLS = ['http:', 'https:', 'mailto:'];
const MEDIA_PROTOCOLS = ['http:', 'https:'];

/**
 * Resolves a README URL the way GitHub does. Returns null when it is invalid
 * or uses a protocol that isn't allowed.
 */
function resolveUrl(
  value: string,
  rootUrl: string,
  readmePath: string,
  protocols: string[],
): string | null {
  const path = value.trim();
  try {
    // A single leading slash means the repository root, not github.com.
    const url = /^\/(?!\/)/.test(path)
      ? new URL(rootUrl + path.slice(1))
      : new URL(path, rootUrl + readmePath);
    return protocols.includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function setOrRemove(element: Element, name: string, value: string | null) {
  if (value) {
    element.setAttribute(name, value);
  } else {
    element.removeAttribute(name);
  }
}

/**
 * Prepares README HTML from the GitHub API for display outside GitHub: points
 * relative URLs at the repository and opens links in a new tab. Returns an
 * empty string when there is nothing to show.
 *
 * The result is still untrusted and must go through Angular's sanitizer.
 */
export function prepareReadmeHtml(html: string, repoUrl: string): string {
  const template = document.createElement('template');
  template.innerHTML = html;
  const readme = template.content;

  // The README can live in a subfolder such as .github/ or docs/.
  const readmePath = (
    readme.querySelector('div#readme')?.getAttribute('data-path') || 'README.md'
  )
    .split('/')
    .map(encodeURIComponent)
    .join('/');
  const linkUrl = (value: string) =>
    resolveUrl(value, `${repoUrl}/blob/HEAD/`, readmePath, LINK_PROTOCOLS);
  const mediaUrl = (value: string) =>
    resolveUrl(value, `${repoUrl}/raw/HEAD/`, readmePath, MEDIA_PROTOCOLS);

  // Heading permalinks only hold an icon, which the sanitizer removes.
  readme.querySelectorAll('a.anchor').forEach((anchor) => anchor.remove());

  // The sanitizer drops inputs, which would hide what a task list has done.
  readme
    .querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
    .forEach((box) => box.replaceWith(box.checked ? '☑ ' : '☐ '));

  // Stops a README from picking up the site's global styles. Forms are skipped
  // because their fields can shadow DOM methods; the sanitizer drops them.
  readme
    .querySelectorAll('[class]:not(form)')
    .forEach((element) => element.removeAttribute('class'));

  readme.querySelectorAll('a[href]').forEach((link) => {
    setOrRemove(link, 'href', linkUrl(link.getAttribute('href') ?? ''));
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  });

  readme.querySelectorAll('img, source, audio, video').forEach((media) => {
    for (const name of ['src', 'poster']) {
      const value = media.getAttribute(name);
      if (value !== null) setOrRemove(media, name, mediaUrl(value));
    }

    const srcset = media.getAttribute('srcset');
    if (srcset !== null) {
      const candidates = srcset
        .replace(/(\s[\d.]+[wx]),/g, '$1, ')
        .split(/,\s+/)
        .map((candidate) => {
          const [url, ...descriptors] = candidate.trim().split(/\s+/);
          const resolved = url && mediaUrl(url);
          return resolved ? [resolved, ...descriptors].join(' ') : '';
        })
        .filter(Boolean);
      setOrRemove(media, 'srcset', candidates.join(', '));
    }
  });

  const hasContent =
    !!readme.textContent?.trim() || !!readme.querySelector('img, video');
  return hasContent ? template.innerHTML : '';
}

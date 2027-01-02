import { prepareReadmeHtml } from './readme-html';

const REPO = 'https://github.com/c2siorg/Webiu';

function render(html: string, path = 'README.md'): HTMLElement {
  const host = document.createElement('template');
  host.innerHTML = prepareReadmeHtml(
    `<div id="readme" data-path="${path}"><article>${html}</article></div>`,
    REPO,
  );
  return host.content.firstElementChild as HTMLElement;
}

function href(value: string, path?: string): string | null {
  return render(`<a href="${value}">link</a>`, path)
    .querySelector('a')!
    .getAttribute('href');
}

function src(value: string, path?: string): string | null {
  return render(`<img src="${value}">`, path)
    .querySelector('img')!
    .getAttribute('src');
}

describe('prepareReadmeHtml', () => {
  it('should point relative links at the repository', () => {
    expect(href('docs/SETUP.md')).toBe(`${REPO}/blob/HEAD/docs/SETUP.md`);
    expect(href('./LICENSE')).toBe(`${REPO}/blob/HEAD/LICENSE`);
    expect(href('/LICENSE')).toBe(`${REPO}/blob/HEAD/LICENSE`);
    expect(href('#setup')).toBe(`${REPO}/blob/HEAD/README.md#setup`);
  });

  it('should point relative images at the raw files', () => {
    expect(src('img/logo.png')).toBe(`${REPO}/raw/HEAD/img/logo.png`);
    expect(src('/img/logo.png')).toBe(`${REPO}/raw/HEAD/img/logo.png`);
  });

  it('should resolve ../ the way GitHub does', () => {
    expect(href('../../issues')).toBe(`${REPO}/issues`);
    expect(href('../LICENSE', 'docs/README.md')).toBe(
      `${REPO}/blob/HEAD/LICENSE`,
    );
    expect(src('../img/logo.png', '.github/README.md')).toBe(
      `${REPO}/raw/HEAD/img/logo.png`,
    );
    expect(href('../../../../../../evil')).toBe('https://github.com/evil');
  });

  it('should encode the README folder', () => {
    expect(href('a.md', 'my docs#1/README.md')).toBe(
      `${REPO}/blob/HEAD/my%20docs%231/a.md`,
    );
  });

  it('should leave absolute URLs alone and make protocol-relative ones https', () => {
    expect(href('https://example.com/a?b=1#c')).toBe(
      'https://example.com/a?b=1#c',
    );
    expect(href('mailto:hi@example.com')).toBe('mailto:hi@example.com');
    expect(href('//example.com/a')).toBe('https://example.com/a');
    expect(src('//example.com/a.png')).toBe('https://example.com/a.png');
  });

  it('should drop unsafe and invalid URLs but keep the link text', () => {
    for (const value of [
      'javascript:alert(1)',
      ' JaVaScRiPt:alert(1)',
      'java&#10;script:alert(1)',
      '&#1;javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:x',
      'file:///etc/passwd',
      'https://',
    ]) {
      expect(href(value)).withContext(value).toBeNull();
    }
    expect(src('data:image/svg+xml,<svg></svg>')).toBeNull();
    expect(render('<a href="javascript:x">text</a>').textContent).toBe('text');
  });

  it('should open every link in a new tab without an opener', () => {
    const link = render(
      '<a href="https://example.com" target="_self" rel="opener">x</a>',
    ).querySelector('a')!;
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('should rewrite every srcset candidate', () => {
    const srcset = (value: string) =>
      render(`<picture><source srcset="${value}"><img src="a.png"></picture>`)
        .querySelector('source')!
        .getAttribute('srcset');

    const expected = `${REPO}/raw/HEAD/a.png 1x, ${REPO}/raw/HEAD/b.png 2x`;
    expect(srcset('a.png 1x, b.png 2x')).toBe(expected);
    expect(srcset('a.png 1x,b.png 2x')).toBe(expected);
    expect(srcset('data:image/png;base64,AA 1x')).toBeNull();
  });

  it('should keep the state of task lists', () => {
    const list = render(
      '<li><input type="checkbox" checked disabled>Done</li>' +
        '<li><input type="checkbox" disabled>Open</li>',
    );
    expect(list.textContent).toBe('☑ Done☐ Open');
  });

  it('should drop classes and heading permalinks', () => {
    const readme = render(
      '<h1 class="maintenance-container">Hi</h1><a class="anchor" href="#hi"></a>',
    );
    expect(readme.querySelector('[class], a')).toBeNull();
  });

  it('should cope with names that shadow DOM properties', () => {
    const readme = render(
      '<img name="body"><form class="x"><input name="removeAttribute">' +
        '<input name="getAttribute"></form><a href="a.md">a</a>',
    );
    expect(readme.querySelector('a')!.getAttribute('href')).toBe(
      `${REPO}/blob/HEAD/a.md`,
    );
  });

  it('should return an empty string for a README without content', () => {
    expect(prepareReadmeHtml('', REPO)).toBe('');
    expect(
      prepareReadmeHtml('<div id="readme"><article> </article></div>', REPO),
    ).toBe('');
    expect(prepareReadmeHtml('<img src="a.png">', REPO)).not.toBe('');
  });
});

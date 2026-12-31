import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ProjectReadmeComponent } from './project-readme.component';

describe('ProjectReadmeComponent', () => {
  const repoUrl = 'https://github.com/c2siorg/Webiu';
  let fixture: ComponentFixture<ProjectReadmeComponent>;
  let element: HTMLElement;
  let http: HttpTestingController;

  const request = (): TestRequest =>
    http.expectOne((req) => req.url.endsWith('/api/v1/projects/Webiu/readme'));
  const content = () => element.querySelector('.readme-content');

  function flush(html: string | null): void {
    request().flush({ html });
    fixture.detectChanges();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProjectReadmeComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(ProjectReadmeComponent);
    fixture.componentInstance.projectName = 'Webiu';
    fixture.componentInstance.repoUrl = repoUrl;
    element = fixture.nativeElement;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  it('should show a loading message, then the README', () => {
    expect(element.textContent).toContain('Loading README...');

    flush('<h1>Webiu</h1><a href="docs/SETUP.md">Setup</a>');

    expect(element.textContent).not.toContain('Loading README...');
    expect(content()!.querySelector('h1')!.textContent).toBe('Webiu');
    const link = content()!.querySelector('a')!;
    expect(link.href).toBe(`${repoUrl}/blob/HEAD/docs/SETUP.md`);
    expect(link.target).toBe('_blank');
    expect(link.rel).toBe('noopener noreferrer');
  });

  it('should collapse and expand', () => {
    flush('<p>Hello</p>');
    const details = element.querySelector('details')!;
    expect(details.open).toBeTrue();

    element.querySelector('summary')!.click();
    expect(details.open).toBeFalse();
  });

  it('should show an empty message when there is no README', () => {
    flush(null);

    expect(content()).toBeNull();
    expect(element.textContent).toContain(
      "This project doesn't have a README yet.",
    );
  });

  it('should show an error, not the empty message, when the request fails', () => {
    request().flush('boom', { status: 500, statusText: 'Error' });
    fixture.detectChanges();

    expect(element.textContent).toContain("Couldn't load the README right now.");
    expect(element.textContent).not.toContain("doesn't have a README");
    expect(
      element.querySelector<HTMLAnchorElement>('.readme-status--error a')!.href,
    ).toBe(repoUrl);
  });

  it('should not render scripts, event handlers or unsafe URLs', () => {
    flush(
      '<p>Safe</p><script>window.readmeXss = 1</script>' +
        '<img src="x.png" onerror="window.readmeXss = 1">' +
        '<svg onload="window.readmeXss = 1"></svg>' +
        '<iframe srcdoc="<script>parent.readmeXss = 1</script>"></iframe>' +
        '<p style="position: fixed" onclick="window.readmeXss = 1">Text</p>' +
        '<a href="javascript:window.readmeXss = 1">a</a>' +
        '<a href="data:text/html,x">b</a>',
    );

    expect(content()!.textContent).toContain('Safe');
    expect(
      content()!.querySelector(
        'script, svg, iframe, [onerror], [onclick], [style], a[href]',
      ),
    ).toBeNull();
    expect('readmeXss' in window).toBeFalse();
  });
});

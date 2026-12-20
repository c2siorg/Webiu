import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import {
  BeginnerIssue,
  BeginnerIssuesComponent,
} from './beginner-issues.component';

function issue(repo: string, number: number, comments = 0): BeginnerIssue {
  return {
    title: `Issue ${number}`,
    url: `https://github.com/c2siorg/${repo}/issues/${number}`,
    number,
    repo,
    labels: [{ name: 'good first issue', color: '7057ff' }],
    comments,
    createdAt: '2026-12-01T10:00:00Z',
  };
}

describe('BeginnerIssuesComponent', () => {
  let fixture: ComponentFixture<BeginnerIssuesComponent>;
  let component: BeginnerIssuesComponent;
  let http: HttpTestingController;

  const flush = (body: object) =>
    http
      .expectOne((req) => req.url.endsWith('/api/v1/issues/beginner'))
      .flush(body);

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BeginnerIssuesComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(BeginnerIssuesComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  const rows = () =>
    fixture.nativeElement.querySelectorAll('.beginner__item') as NodeList;

  it('should render one row per issue with a sorted repo list', () => {
    flush({
      total: 3,
      issues: [issue('Webiu', 1, 2), issue('RayZed', 2), issue('Webiu', 3, 1)],
    });
    fixture.detectChanges();

    expect(rows().length).toBe(3);
    expect(component.repos).toEqual(['RayZed', 'Webiu']);
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Webiu#1');
    expect(text).toContain('2 comments');
    expect(text).toContain('1 comment');
  });

  it('should filter by repository', () => {
    flush({
      total: 3,
      issues: [issue('Webiu', 1), issue('RayZed', 2), issue('Webiu', 3)],
    });
    fixture.detectChanges();

    const select: HTMLSelectElement =
      fixture.nativeElement.querySelector('#beginner-repo');
    select.value = 'Webiu';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(rows().length).toBe(2);

    select.value = '';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(rows().length).toBe(3);
  });

  it('should hide the repo filter when all issues are in one repo', () => {
    flush({ total: 2, issues: [issue('Webiu', 1), issue('Webiu', 2)] });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('#beginner-repo')).toBeNull();
  });

  it('should show an empty message when there are no issues', () => {
    flush({ total: 0, issues: [] });
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(
      'No beginner issues are open at the moment.',
    );
  });

  it('should show an error with a GitHub link when the request fails', () => {
    http
      .expectOne((req) => req.url.endsWith('/api/v1/issues/beginner'))
      .flush('boom', { status: 500, statusText: 'Error' });
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(
      "Couldn't load issues right now.",
    );
    const link: HTMLAnchorElement = fixture.nativeElement.querySelector(
      '.beginner__status--error a',
    );
    expect(link.href).toContain('github.com/search');
  });
});

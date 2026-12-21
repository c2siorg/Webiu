import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ProjectCacheService } from './project-cache.service';

describe('ProjectCacheService', () => {
  let service: ProjectCacheService;
  let http: HttpTestingController;
  const empty = { total: 0, page: 1, limit: 9, repositories: [] };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(ProjectCacheService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('should send page and limit without filters when none are set', () => {
    service.getProjects(2, 9).subscribe();

    const req = http.expectOne((r) => r.url.endsWith('/api/v1/projects'));
    expect(req.request.params.get('page')).toBe('2');
    expect(req.request.params.get('limit')).toBe('9');
    expect(req.request.params.has('language')).toBeFalse();
    expect(req.request.params.has('topic')).toBeFalse();
    req.flush(empty);
  });

  it('should send language and topic filters', () => {
    service
      .getProjects(1, 9, { language: 'C++', topic: 'gsoc' })
      .subscribe();

    const req = http.expectOne((r) => r.url.endsWith('/api/v1/projects'));
    expect(req.request.params.get('language')).toBe('C++');
    expect(req.request.params.get('topic')).toBe('gsoc');
    req.flush(empty);
  });

  it('should cache filtered and unfiltered pages separately', () => {
    service.getProjects(1, 9).subscribe();
    http.expectOne((r) => !r.params.has('language')).flush(empty);

    service.getProjects(1, 9, { language: 'Python' }).subscribe();
    http.expectOne((r) => r.params.get('language') === 'Python').flush(empty);

    // Both are cached now, so no more requests.
    service.getProjects(1, 9).subscribe();
    service.getProjects(1, 9, { language: 'Python' }).subscribe();
  });

  it('should pass the query and filters to search', () => {
    service.searchProjects('web ui', 1, 9, { topic: 'gsoc' }).subscribe();

    const req = http.expectOne((r) =>
      r.url.endsWith('/api/v1/projects/search'),
    );
    expect(req.request.params.get('q')).toBe('web ui');
    expect(req.request.params.get('topic')).toBe('gsoc');
    req.flush(empty);
  });

  it('should fetch the filter options once', () => {
    const options = {
      languages: [{ name: 'TypeScript', count: 3 }],
      topics: [{ name: 'gsoc', count: 2 }],
    };
    let result: unknown;
    service.getProjectFilters().subscribe((r) => (result = r));
    http
      .expectOne((r) => r.url.endsWith('/api/v1/projects/filters'))
      .flush(options);
    expect(result).toEqual(options);

    service.getProjectFilters().subscribe();
  });
});

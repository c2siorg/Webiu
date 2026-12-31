import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideToastr } from 'ngx-toastr';
import { RouterTestingModule } from '@angular/router/testing';
import { ActivatedRoute, ParamMap, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';

import { ProjectsComponent } from './projects.component';
import { Project, ProjectResponse } from './project.model';
import { ProjectCacheService } from '../../services/project-cache.service';

function project(name: string, language: string, topics: string[]): Project {
  return {
    name,
    language,
    topics,
    description: '',
    html_url: `https://github.com/c2siorg/${name}`,
    open_issues_count: 0,
    pull_requests: 0,
    stargazers_count: 0,
    forks_count: 0,
    size: 0,
    license: null,
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
  } as unknown as Project;
}

describe('ProjectsComponent', () => {
  let component: ProjectsComponent;
  let fixture: ComponentFixture<ProjectsComponent>;
  let cache: jasmine.SpyObj<ProjectCacheService>;
  let queryParams$: BehaviorSubject<ParamMap>;
  let navigate: jasmine.Spy;

  const page = (repositories: Project[]) =>
    of({ total: repositories.length, page: 1, limit: 9, repositories });

  beforeEach(async () => {
    queryParams$ = new BehaviorSubject(convertToParamMap({}));
    cache = jasmine.createSpyObj<ProjectCacheService>('ProjectCacheService', [
      'getProjects',
      'searchProjects',
      'getProjectFilters',
      'getFallbackProjects',
    ]);
    cache.getProjects.and.returnValue(
      page([project('Webiu', 'TypeScript', ['gsoc'])]),
    );
    cache.searchProjects.and.returnValue(page([]));
    cache.getProjectFilters.and.returnValue(
      of({
        languages: [
          { name: 'TypeScript', count: 3 },
          { name: 'Python', count: 1 },
        ],
        topics: [{ name: 'gsoc', count: 2 }],
      }),
    );

    await TestBed.configureTestingModule({
      imports: [ProjectsComponent, RouterTestingModule],
      providers: [
        provideHttpClient(),
        provideToastr(),
        { provide: ProjectCacheService, useValue: cache },
        { provide: ActivatedRoute, useValue: { queryParamMap: queryParams$ } },
      ],
    }).compileComponents();

    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture = TestBed.createComponent(ProjectsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  const select = (label: string): HTMLSelectElement =>
    fixture.nativeElement.querySelector(`select[aria-label="${label}"]`);

  it('should create and load the filter options', () => {
    expect(component).toBeTruthy();
    expect(select('Filter by language').options.length).toBe(3);
    expect(select('Filter by topic').options.length).toBe(2);
    expect(cache.getProjects).toHaveBeenCalledWith(1, 9, {
      language: undefined,
      topic: undefined,
    });
  });

  it('should refetch from page 1 with the chosen language', () => {
    component.currentPage = 3;
    const languageSelect = select('Filter by language');
    languageSelect.value = 'Python';
    languageSelect.dispatchEvent(new Event('change'));

    expect(component.currentPage).toBe(1);
    expect(cache.getProjects).toHaveBeenCalledWith(1, 9, {
      language: 'Python',
      topic: undefined,
    });
  });

  it('should pass filters to search too', () => {
    component.selectedTopic = 'gsoc';
    component.onSearch('web');

    expect(cache.searchProjects).toHaveBeenCalledWith('web', 1, 9, {
      language: undefined,
      topic: 'gsoc',
    });
  });

  it('should toggle the topic filter from a card tag and show a chip', () => {
    component.onTopicSelected('gsoc');
    fixture.detectChanges();

    expect(component.selectedTopic).toBe('gsoc');
    const chip: HTMLButtonElement =
      fixture.nativeElement.querySelector('.filter-chip');
    expect(chip.textContent).toContain('Topic: gsoc');

    component.onTopicSelected('GSoC');
    expect(component.selectedTopic).toBe('');
  });

  it('should clear all filters', () => {
    component.selectedLanguage = 'Python';
    component.selectedTopic = 'gsoc';
    fixture.detectChanges();

    (
      fixture.nativeElement.querySelector('.clear-filters') as HTMLButtonElement
    ).click();

    expect(component.hasActiveFilters).toBeFalse();
    expect(cache.getProjects).toHaveBeenCalledWith(1, 9, {
      language: undefined,
      topic: undefined,
    });
  });

  it('should filter the static fallback data when the server is down', () => {
    cache.getProjects.and.returnValue(throwError(() => new Error('down')));
    cache.getFallbackProjects.and.returnValue(
      page([
        project('Webiu', 'TypeScript', ['gsoc']),
        project('ML', 'Python', ['GSoC']),
        project('Api', 'TypeScript', []),
      ]),
    );

    component.selectedLanguage = 'typescript';
    component.onTopicSelected('gsoc');

    expect(component.displayProjects.map((p) => p.name)).toEqual(['Webiu']);
    expect(component.serverTotal).toBe(1);
  });

  it('should still work when the filter options fail to load', () => {
    cache.getProjectFilters.and.returnValue(throwError(() => new Error('x')));
    const next = TestBed.createComponent(ProjectsComponent);
    next.detectChanges();

    expect(next.componentInstance.languageOptions).toEqual([]);
    expect(next.nativeElement.querySelector('.filter-row')).toBeNull();
  });

  describe('filters in the URL', () => {
    const urlParams = () => navigate.calls.mostRecent().args[1].queryParams;

    it('should read language and topic from the query params on load', () => {
      queryParams$.next(convertToParamMap({ language: 'Python', topic: 'gsoc' }));
      cache.getProjects.calls.reset();
      const next = TestBed.createComponent(ProjectsComponent);
      next.detectChanges();

      expect(next.componentInstance.selectedLanguage).toBe('Python');
      expect(next.componentInstance.selectedTopic).toBe('gsoc');
      expect(cache.getProjects).toHaveBeenCalledOnceWith(1, 9, {
        language: 'Python',
        topic: 'gsoc',
      });
      const languageSelect: HTMLSelectElement = next.nativeElement.querySelector(
        'select[aria-label="Filter by language"]',
      );
      expect(languageSelect.value).toBe('Python');
    });

    it('should select the matching dropdown option case-insensitively', () => {
      queryParams$.next(convertToParamMap({ language: 'typescript' }));
      const next = TestBed.createComponent(ProjectsComponent);
      next.detectChanges();

      const languageSelect: HTMLSelectElement = next.nativeElement.querySelector(
        'select[aria-label="Filter by language"]',
      );
      expect(languageSelect.value).toBe('TypeScript');
    });

    it('should put a chosen filter in the query params', () => {
      const languageSelect = select('Filter by language');
      languageSelect.value = 'Python';
      languageSelect.dispatchEvent(new Event('change'));

      expect(urlParams()).toEqual({ language: 'Python', topic: null });
      expect(navigate.calls.mostRecent().args[1].queryParamsHandling).toBe('merge');

      component.onTopicSelected('gsoc');
      expect(urlParams()).toEqual({ language: 'Python', topic: 'gsoc' });
    });

    it('should remove cleared filters from the query params', () => {
      component.selectedLanguage = 'Python';
      component.selectedTopic = 'gsoc';

      component.clearTopic();
      expect(urlParams()).toEqual({ language: 'Python', topic: null });

      component.clearFilters();
      expect(urlParams()).toEqual({ language: null, topic: null });
    });

    it('should follow the URL on back/forward and not refetch for its own updates', () => {
      component.currentPage = 2;
      cache.getProjects.calls.reset();

      queryParams$.next(convertToParamMap({ topic: 'gsoc' }));
      expect(component.selectedTopic).toBe('gsoc');
      expect(cache.getProjects).toHaveBeenCalledOnceWith(1, 9, {
        language: undefined,
        topic: 'gsoc',
      });

      cache.getProjects.calls.reset();
      queryParams$.next(convertToParamMap({ topic: 'gsoc' }));
      expect(cache.getProjects).not.toHaveBeenCalled();
    });
  });

  it('should request counts from the repository owner', () => {
    const project = { html_url: 'https://github.com/example-org/portal' } as Project;

    expect(component.ownerOf(project)).toBe('example-org');
  });

  it('should fall back when the repository URL is missing or invalid', () => {
    for (const html_url of [undefined, '', 'not a url', 'https://github.com']) {
      expect(component.ownerOf({ html_url } as Project)).toBe('c2siorg');
    }
  });

  it('should show only the latest results when filters change quickly', () => {
    const slow = new Subject<ProjectResponse>();
    const fast = new Subject<ProjectResponse>();
    cache.getProjects.and.returnValues(slow, fast);

    component.onTopicSelected('gsoc');
    component.onTopicSelected('ml');

    fast.next({ total: 1, page: 1, limit: 9, repositories: [project('ML', 'Python', ['ml'])] } as ProjectResponse);
    slow.next({ total: 1, page: 1, limit: 9, repositories: [project('Webiu', 'TypeScript', ['gsoc'])] } as ProjectResponse);

    expect(component.selectedTopic).toBe('ml');
    expect(component.displayProjects.map((p) => p.name)).toEqual(['ML']);
    expect(component.isLoading).toBeFalse();
  });
});

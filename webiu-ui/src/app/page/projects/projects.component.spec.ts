import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideToastr } from 'ngx-toastr';
import { RouterTestingModule } from '@angular/router/testing';
import { of, throwError } from 'rxjs';

import { ProjectsComponent } from './projects.component';
import { Project } from './project.model';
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

  const page = (repositories: Project[]) =>
    of({ total: repositories.length, page: 1, limit: 9, repositories });

  beforeEach(async () => {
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
      ],
    }).compileComponents();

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
});

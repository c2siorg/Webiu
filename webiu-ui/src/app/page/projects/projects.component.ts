import { Component, OnInit, inject, DestroyRef } from '@angular/core';
import { Meta } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, Subject, catchError, map, of, switchMap, tap } from 'rxjs';

import { ProjectsCardComponent } from '../../components/projects-card/projects-card.component';
import { Project, ProjectResponse } from './project.model';
import { FormsModule } from '@angular/forms';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import {
  FilterOption,
  ProjectCacheService,
  ProjectFilters,
} from 'src/app/services/project-cache.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RevealOnScrollDirective } from '../../shared/reveal-on-scroll.directive';

/** What one load produced: a page from the API, the static fallback data, or nothing. */
type LoadResult =
  | { source: 'api'; response: ProjectResponse }
  | { source: 'fallback'; data: ProjectResponse }
  | { source: 'none' };

@Component({
  selector: 'app-projects',
  standalone: true,
  imports: [
    FormsModule,
    ProjectsCardComponent,
    LoadingSpinnerComponent,
    RevealOnScrollDirective,
  ],
  templateUrl: './projects.component.html',
  styleUrls: ['./projects.component.scss'],
})
export class ProjectsComponent implements OnInit {
  displayProjects: Project[] = [];
  searchTerm = '';
  isLoading = true;
  currentPage = 1;
  projectsPerPage = 9;
  totalPages = 1;
  serverTotal = 0;
  searchError: string | null = null;
  selectedLanguage = '';
  selectedTopic = '';
  languageOptions: FilterOption[] = [];
  topicOptions: FilterOption[] = [];

  private metaService = inject(Meta);
  private destroyRef = inject(DestroyRef);
  private projectCacheService = inject(ProjectCacheService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private fallbackData: ProjectResponse | null = null;
  /** Each emission starts a load; switchMap drops the answer of any load still in flight. */
  private loads$ = new Subject<void>();

  ngOnInit(): void {
    this.metaService.updateTag({
      name: 'description',
      content: 'Explore the open-source projects hosted by C2SI and SCoRe Lab.',
    });
    this.metaService.updateTag({
      property: 'og:title',
      content: 'Projects | Webiu 2.0',
    });
    this.metaService.updateTag({
      property: 'og:description',
      content: 'Explore the open-source projects hosted by C2SI and SCoRe Lab.',
    });

    this.loads$
      .pipe(
        switchMap(() => this.load()),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((result) => this.show(result));

    // The URL holds the filters, so a reload or a shared link keeps them. This also runs on
    // the first load and on back/forward; it refetches only when the filters really changed.
    let first = true;
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const language = params.get('language')?.trim() ?? '';
        const topic = params.get('topic')?.trim() ?? '';
        const changed =
          language !== this.selectedLanguage || topic !== this.selectedTopic;
        this.selectedLanguage = language;
        this.selectedTopic = topic;
        if (first || changed) {
          if (!first) this.currentPage = 1;
          first = false;
          this.fetchCurrentPage();
        }
      });

    this.loadFilterOptions();
  }

  get filters(): ProjectFilters {
    return {
      language: this.selectedLanguage || undefined,
      topic: this.selectedTopic || undefined,
    };
  }

  get hasActiveFilters(): boolean {
    return !!(this.selectedLanguage || this.selectedTopic);
  }

  /** Fills the language/topic dropdowns. The page works without them. */
  private loadFilterOptions(): void {
    this.projectCacheService
      .getProjectFilters()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (options) => {
          this.languageOptions = options?.languages ?? [];
          this.topicOptions = options?.topics ?? [];
        },
        error: () => {
          this.languageOptions = [];
          this.topicOptions = [];
        },
      });
  }

  onLanguageChange(event: Event): void {
    this.selectedLanguage = (event.target as HTMLSelectElement).value;
    this.applyFilters();
  }

  onTopicChange(event: Event): void {
    this.selectedTopic = (event.target as HTMLSelectElement).value;
    this.applyFilters();
  }

  /** Called when a topic tag on a card is clicked; clicking it again clears it. */
  onTopicSelected(topic: string): void {
    this.selectedTopic =
      this.selectedTopic.toLowerCase() === topic.toLowerCase() ? '' : topic;
    this.applyFilters();
  }

  clearLanguage(): void {
    this.selectedLanguage = '';
    this.applyFilters();
  }

  clearTopic(): void {
    this.selectedTopic = '';
    this.applyFilters();
  }

  clearFilters(): void {
    this.selectedLanguage = '';
    this.selectedTopic = '';
    this.applyFilters();
  }

  private applyFilters(): void {
    this.currentPage = 1;
    this.fetchCurrentPage();
    this.updateUrl();
  }

  /** Writes the filters to the query params; an empty filter is removed from the URL. */
  private updateUrl(): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        language: this.selectedLanguage || null,
        topic: this.selectedTopic || null,
      },
      queryParamsHandling: 'merge',
    });
  }

  /** Same matching as the server, used on the static fallback data. */
  private matchesFilters(project: Project): boolean {
    const language = this.selectedLanguage.toLowerCase();
    const topic = this.selectedTopic.toLowerCase();
    if (language && (project.language || '').toLowerCase() !== language) {
      return false;
    }
    if (topic && !(project.topics || []).some((t) => t.toLowerCase() === topic)) {
      return false;
    }
    return true;
  }

  /** Shows one page of the static fallback data, with filters applied. */
  private showFallbackPage(data: ProjectResponse): void {
    const matching = data.repositories.filter((p) => this.matchesFilters(p));
    this.serverTotal = matching.length;
    const start = (this.currentPage - 1) * this.projectsPerPage;
    this.displayProjects = matching.slice(start, start + this.projectsPerPage);
    this.totalPages = Math.max(
      1,
      Math.ceil(this.serverTotal / this.projectsPerPage),
    );
    this.isLoading = false;
  }

  onSearch(term?: string): void {
    if (term !== undefined) {
      this.searchTerm = term;
    }
    this.currentPage = 1;
    this.searchError = null;
    this.fetchCurrentPage();
  }

  /**
   * Single entry point for all data fetching.
   * Routes to search or listing based on searchTerm, always server-paginated.
   * Only the latest request is shown: when filters or pages change quickly, the answer
   * of an older request that arrives late is dropped instead of replacing newer results.
   */
  private fetchCurrentPage(): void {
    this.isLoading = true;
    this.loads$.next();
  }

  /** One load for the current page, search term and filters. Never errors. */
  private load(): Observable<LoadResult> {
    const request$ = this.searchTerm
      ? this.projectCacheService.searchProjects(
        this.searchTerm,
        this.currentPage,
        this.projectsPerPage,
        this.filters,
      )
      : this.projectCacheService.getProjects(
        this.currentPage,
        this.projectsPerPage,
        this.filters,
      );

    return request$.pipe(
      map((response): LoadResult => ({ source: 'api', response })),
      catchError((): Observable<LoadResult> => {
        // Search errors are shown by the global error interceptor.
        if (this.searchTerm) return of({ source: 'none' });
        // When the backend is down, we fall back to the local static projects.json backup.
        // It is kept after the first download so page changes don't fetch it again.
        const data$ = this.fallbackData
          ? of(this.fallbackData)
          : this.projectCacheService
            .getFallbackProjects()
            .pipe(tap((data) => (this.fallbackData = data)));
        return data$.pipe(
          map((data): LoadResult => ({ source: 'fallback', data })),
          catchError(() => of<LoadResult>({ source: 'none' })),
        );
      }),
    );
  }

  private show(result: LoadResult): void {
    if (result.source === 'api') {
      this.serverTotal = result.response.total;
      this.displayProjects = result.response.repositories;
      this.totalPages = Math.max(
        1,
        Math.ceil(this.serverTotal / this.projectsPerPage),
      );
      this.searchError = null;
      this.isLoading = false;
    } else if (result.source === 'fallback') {
      this.showFallbackPage(result.data);
    } else {
      this.displayProjects = [];
      this.serverTotal = 0;
      this.totalPages = 1;
      this.isLoading = false;
    }
  }

  ownerOf(project: Project): string {
    try {
      return new URL(project.html_url).pathname.split('/')[1] || 'c2siorg';
    } catch {
      return 'c2siorg';
    }
  }

  trackByProjectName(index: number, project: Project): string {
    return project.name;
  }

  nextPage(): void {
    if (this.currentPage < this.totalPages) {
      this.currentPage++;
      this.fetchCurrentPage();
    }
  }

  prevPage(): void {
    if (this.currentPage > 1) {
      this.currentPage--;
      this.fetchCurrentPage();
    }
  }

  goToFirstPage(): void {
    if (this.currentPage !== 1) {
      this.currentPage = 1;
      this.fetchCurrentPage();
    }
  }

  goToLastPage(): void {
    if (this.currentPage !== this.totalPages) {
      this.currentPage = this.totalPages;
      this.fetchCurrentPage();
    }
  }

  onItemsPerPageChange(event: Event): void {
    const selectElement = event.target as HTMLSelectElement;
    this.projectsPerPage = parseInt(selectElement.value, 10);
    this.currentPage = 1;
    this.fetchCurrentPage();
  }
}

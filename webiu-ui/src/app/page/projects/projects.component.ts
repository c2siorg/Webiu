import { Component, OnInit, inject, DestroyRef } from '@angular/core';
import { Meta } from '@angular/platform-browser';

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
  org = 'c2siorg';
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
  private fallbackData: ProjectResponse | null = null;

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

    this.fetchCurrentPage();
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
   */
  private fetchCurrentPage(): void {
    this.isLoading = true;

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

    request$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (response) => {
        this.serverTotal = response.total;
        this.displayProjects = response.repositories;
        this.totalPages = Math.max(
          1,
          Math.ceil(this.serverTotal / this.projectsPerPage),
        );
        this.searchError = null;
        this.isLoading = false;
      },
      error: () => {
        if (!this.searchTerm) {
          // When the backend is down, we fall back to loading the local static projects.json backup.
          // We cache it locally to avoid repeatedly downloading the full dataset on every page change.
          if (this.fallbackData) {
            this.showFallbackPage(this.fallbackData);
          } else {
            this.projectCacheService.getFallbackProjects().subscribe({
              next: (data: ProjectResponse) => {
                this.fallbackData = data;
                this.showFallbackPage(data);
              },
              error: () => {
                this.displayProjects = [];
                this.serverTotal = 0;
                this.totalPages = 1;
                this.isLoading = false;
              }
            });
          }
        } else {
          // Global error interceptor will handle the notification
          this.displayProjects = [];
          this.serverTotal = 0;
          this.totalPages = 1;
          this.isLoading = false;
        }
      },
    });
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
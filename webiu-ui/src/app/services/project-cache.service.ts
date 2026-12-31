import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { tap } from 'rxjs/operators';
import { environment } from '../../environments/environment';
import {
  Project,
  ProjectInsights,
  ProjectReadme,
  ProjectResponse,
  Contributor,
} from '../page/projects/project.model';

export interface ProjectFilters {
  language?: string;
  topic?: string;
}

export interface FilterOption {
  name: string;
  count: number;
}

export interface ProjectFilterOptions {
  languages: FilterOption[];
  topics: FilterOption[];
}

/** Adds the set filters to the params (unset ones are left out). */
function withFilters(params: HttpParams, filters: ProjectFilters): HttpParams {
  let result = params;
  if (filters.language) result = result.set('language', filters.language);
  if (filters.topic) result = result.set('topic', filters.topic);
  return result;
}

function filtersKey(filters: ProjectFilters): string {
  return `${filters.language ?? ''}_${filters.topic ?? ''}`;
}

@Injectable({
  providedIn: 'root',
})
export class ProjectCacheService {
  private http = inject(HttpClient);
  private cache = new Map<string, any>();

  /**
   * Fetches a paginated list of projects from the backend, using client-side cache.
   */
  getProjects(
    page = 1,
    limit = 10,
    filters: ProjectFilters = {},
  ): Observable<ProjectResponse> {
    const cacheKey = `projects_${page}_${limit}_${filtersKey(filters)}`;
    if (this.cache.has(cacheKey)) {
      return of(this.cache.get(cacheKey));
    }
    const params = withFilters(
      new HttpParams().set('page', page).set('limit', limit),
      filters,
    );
    return this.http.get<ProjectResponse>(
      `${environment.serverUrl}/api/v1/projects`,
      { params },
    ).pipe(
      tap((res) => this.cache.set(cacheKey, res))
    );
  }

  /**
   * Fetches internal metadata for a single project, using client-side cache.
   */
  getProjectByName(name: string): Observable<Project> {
    const cacheKey = `project_name_${name}`;
    if (this.cache.has(cacheKey)) {
      return of(this.cache.get(cacheKey));
    }
    return this.http.get<Project>(
      `${environment.serverUrl}/api/v1/projects/${name}`,
    ).pipe(
      tap((res) => this.cache.set(cacheKey, res))
    );
  }

  /**
   * Fetches analytical insights, using client-side cache.
   */
  getProjectInsights(name: string): Observable<ProjectInsights> {
    const cacheKey = `project_insights_${name}`;
    if (this.cache.has(cacheKey)) {
      return of(this.cache.get(cacheKey));
    }
    return this.http.get<ProjectInsights>(
      `${environment.serverUrl}/api/v1/projects/${name}/insights`,
    ).pipe(
      tap((res) => this.cache.set(cacheKey, res))
    );
  }

  /**
   * Fetches the project's README, using client-side cache.
   */
  getProjectReadme(name: string): Observable<ProjectReadme> {
    const cacheKey = `project_readme_${name}`;
    if (this.cache.has(cacheKey)) {
      return of(this.cache.get(cacheKey));
    }
    return this.http.get<ProjectReadme>(
      `${environment.serverUrl}/api/v1/projects/${name}/readme`,
    ).pipe(
      tap((res) => this.cache.set(cacheKey, res))
    );
  }

  /**
   * Fetches project contributors, using client-side cache.
   */
  getProjectContributors(name: string): Observable<Contributor[]> {
    const cacheKey = `project_contributors_${name}`;
    if (this.cache.has(cacheKey)) {
      return of(this.cache.get(cacheKey));
    }
    return this.http.get<Contributor[]>(
      `${environment.serverUrl}/api/v1/projects/${name}/contributors`,
    ).pipe(
      tap((res) => this.cache.set(cacheKey, res))
    );
  }

  /**
   * Searches repositories with pagination, using client-side cache.
   */
  searchProjects(
    query: string,
    page = 1,
    limit = 10,
    filters: ProjectFilters = {},
  ): Observable<ProjectResponse> {
    const cacheKey = `projects_search_${query}_${page}_${limit}_${filtersKey(filters)}`;
    if (this.cache.has(cacheKey)) {
      return of(this.cache.get(cacheKey));
    }
    const params = withFilters(
      new HttpParams().set('q', query).set('page', page).set('limit', limit),
      filters,
    );
    return this.http.get<ProjectResponse>(
      `${environment.serverUrl}/api/v1/projects/search`,
      { params },
    ).pipe(
      tap((res) => this.cache.set(cacheKey, res))
    );
  }

  /**
   * Languages and topics used across the org's repositories, with counts.
   */
  getProjectFilters(): Observable<ProjectFilterOptions> {
    const cacheKey = 'project_filters';
    if (this.cache.has(cacheKey)) {
      return of(this.cache.get(cacheKey));
    }
    return this.http.get<ProjectFilterOptions>(
      `${environment.serverUrl}/api/v1/projects/filters`,
    ).pipe(
      tap((res) => this.cache.set(cacheKey, res))
    );
  }

  /**
   * Fetches the static fallback backup of projects.
   */
  getFallbackProjects(): Observable<ProjectResponse> {
    const cacheKey = 'fallback_projects';
    if (this.cache.has(cacheKey)) {
      return of(this.cache.get(cacheKey));
    }
    return this.http.get<ProjectResponse>('assets/data/projects.json').pipe(
      tap((res) => this.cache.set(cacheKey, res))
    );
  }

  /**
   * Clears the client-side cache.
   */
  clearCache(): void {
    this.cache.clear();
  }
}
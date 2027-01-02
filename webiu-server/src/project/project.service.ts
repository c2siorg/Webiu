import {
  Injectable,
  Logger,
  InternalServerErrorException,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { GithubService } from '../github/github.service';
import { GithubGraphqlService } from '../github/github.graphql.service';
import { CacheService } from '../common/cache.service';
import { AxiosError } from 'axios';

const CACHE_TTL = 300; // 5 minutes
const INSIGHTS_CACHE_TTL = 3600; // 1 hour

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

export interface BeginnerIssue {
  title: string;
  url: string;
  number: number;
  repo: string;
  labels: { name: string; color: string }[];
  comments: number;
  createdAt: string;
}

export interface BeginnerIssuesResponse {
  /** Total matches on GitHub; `issues` holds at most the 100 newest. */
  total: number;
  issues: BeginnerIssue[];
}

export interface GithubRepo {
  name: string;
  description?: string;
  html_url: string;
  language?: string;
  topics?: string[];
  created_at?: string | Date;
  updated_at?: string | Date;
  stargazers_count?: number;
  forks_count?: number;
  size?: number;
  license?: { spdx_id: string } | null;
  open_issues_count?: number;
  pull_requests?: number;
}

// Badge thresholds for project insights
const MATURITY_MIN_STARS = 50;
const MATURITY_MIN_AGE_YEARS = 1;
const MAINTENANCE_STALE_DAYS = 90;
const POLYGLOT_MIN_LANGUAGES = 3;
const ACTIVITY_HIGH_COMMITS = 10;
const HEALTH_HEALTHY_ISSUES_PER_YEAR = 5;
const HEALTH_MODERATE_ISSUES_PER_YEAR = 20;
const SIZE_LARGE_THRESHOLD_MB = 50;

@Injectable()
export class ProjectService {
  private readonly logger = new Logger(ProjectService.name);

  constructor(
    private githubService: GithubService,
    private githubGraphqlService: GithubGraphqlService,
    private cacheService: CacheService,
  ) {}

  /** Cache-key suffix for a set of filters (empty when none are set). */
  private filterKey(filters: ProjectFilters): string {
    const language = filters.language?.toLowerCase() ?? '';
    const topic = filters.topic?.toLowerCase() ?? '';
    return language || topic ? `_l${language}_t${topic}` : '';
  }

  /**
   * Keeps repos matching the language (case-insensitive, exact) and the
   * topic (case-insensitive, must be one of the repo's topics).
   */
  private applyRepoFilters<
    T extends { language?: string | null; topics?: string[] },
  >(repos: T[], filters: ProjectFilters): T[] {
    const language = filters.language?.toLowerCase();
    const topic = filters.topic?.toLowerCase();
    if (!language && !topic) return repos;

    return repos.filter((repo) => {
      if (language && (repo.language || '').toLowerCase() !== language) {
        return false;
      }
      if (
        topic &&
        !(repo.topics || []).some((t) => t.toLowerCase() === topic)
      ) {
        return false;
      }
      return true;
    });
  }

  async getAllProjects(page = 1, limit = 10, filters: ProjectFilters = {}) {
    const cacheKey = `projects_p${page}_pp${limit}${this.filterKey(filters)}`;
    const cached = this.cacheService.get<{
      total: number;
      page: number;
      limit: number;
      repositories: any[];
    }>(cacheKey);
    if (cached) return cached;

    try {
      const allRepos = this.applyRepoFilters(
        await this.githubService.getAllOrgReposSorted(),
        filters,
      );
      const total = allRepos.length;

      const startIndex = (page - 1) * limit;
      const pageRepos = allRepos.slice(startIndex, startIndex + limit);

      const enriched = await this.enrichWithPullCounts(pageRepos);

      const result = { total, page, limit, repositories: enriched };
      this.cacheService.set(cacheKey, result, CACHE_TTL);
      return result;
    } catch (error) {
      this.logger.error(
        'Error fetching repositories:',
        error.response?.data || error.message,
      );
      throw new InternalServerErrorException('Internal server error');
    }
  }

  /**
   * Languages and topics used across the org's repositories, with how many
   * repos use each, most common first. Feeds the Projects page filters.
   */
  async getProjectFilters(): Promise<ProjectFilterOptions> {
    const cacheKey = 'project_filters';
    const cached = this.cacheService.get<ProjectFilterOptions>(cacheKey);
    if (cached) return cached;

    try {
      const repos = await this.githubService.getAllOrgReposSorted();
      const languages = new Map<string, number>();
      const topics = new Map<string, number>();
      const names = new Map<string, string>();
      const increment = (counts: Map<string, number>, name: string): void => {
        const key = name.toLowerCase();
        counts.set(key, (counts.get(key) || 0) + 1);
        names.set(key, name);
      };

      for (const repo of repos) {
        if (repo.language) increment(languages, repo.language);
        for (const topic of new Set(
          (repo.topics || []).map((t) => t.toLowerCase()),
        )) {
          increment(topics, topic);
        }
      }

      const toOptions = (counts: Map<string, number>): FilterOption[] =>
        Array.from(counts.entries())
          .map(([key, count]) => ({ name: names.get(key) ?? key, count }))
          .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

      const result = {
        languages: toOptions(languages),
        topics: toOptions(topics),
      };
      this.cacheService.set(cacheKey, result, CACHE_TTL);
      return result;
    } catch (error) {
      this.logger.error(
        'Error building project filters:',
        error.response?.data || error.message,
      );
      throw new InternalServerErrorException('Failed to load project filters');
    }
  }

  async getRepoTechStack(repoName: string) {
    if (!repoName) {
      throw new BadRequestException('Repository name is required');
    }

    const cacheKey = `tech_stack_${repoName}`;
    const cached = this.cacheService.get(cacheKey);
    if (cached) return cached;

    try {
      const langMap = await this.githubService.getRepoLanguages(repoName);
      const result = { languages: Object.keys(langMap) };
      this.cacheService.set(cacheKey, result, CACHE_TTL);
      return result;
    } catch (error) {
      this.logger.error(
        'Error fetching tech stack:',
        error.response?.data || error.message,
      );
      throw new InternalServerErrorException('Failed to fetch tech stack');
    }
  }

  async getIssuesAndPr(org: string, repo: string) {
    if (!org || !repo) {
      throw new BadRequestException('Organization and repository are required');
    }

    const cacheKey = `issues_pr_count_${org}_${repo}`;
    const cached = this.cacheService.get(cacheKey);
    if (cached) return cached;

    try {
      const data = await this.githubService.getRepoIssues(org, repo);

      const issues = data.filter((item) => !item.pull_request).length;
      const pullRequests = data.filter((item) => item.pull_request).length;

      const result = { issues, pullRequests };
      this.cacheService.set(cacheKey, result);
      return result;
    } catch (error) {
      if (error instanceof AxiosError && error.response?.status === 404) {
        throw new NotFoundException(
          `Repository ${org}/${repo} not found on GitHub`,
        );
      }
      this.logger.error(
        'Error fetching issues and PRs:',
        error.response?.data || error.message,
      );
      throw new InternalServerErrorException('Failed to fetch issues and PRs');
    }
  }

  /**
   * Retrieves enriched metadata for a single project by name.
   * Directly fetches the individual repository to optimize performance.
   */
  async getProjectByName(name: string) {
    // Validate repository name format (alphanumeric, hyphens, underscores)
    if (!name || !/^[a-zA-Z0-9-_\.]+$/.test(name)) {
      throw new BadRequestException('Invalid project name provided');
    }

    const cacheKey = `project_details_${name}`;
    const cached = this.cacheService.get(cacheKey);
    if (cached) return cached;

    try {
      // Direct fetch of a single repo as requested by maintainers
      const project = await this.githubService.getRepo(name);

      if (!project) {
        throw new NotFoundException(`Project ${name} not found`);
      }

      // Fetch languages and PR counts
      const [languages, pulls] = await Promise.all([
        this.githubService.getRepoLanguages(name),
        this.githubService.getRepoPulls(name).catch(() => []),
      ]);

      const result = {
        ...project,
        languages,
        pull_requests: pulls.length,
      };

      this.cacheService.set(cacheKey, result, CACHE_TTL);
      return result;
    } catch (error: unknown) {
      if (error instanceof NotFoundException) throw error;

      if (error instanceof AxiosError && error.response?.status === 404) {
        throw new NotFoundException(`Project ${name} not found on GitHub`);
      }

      this.logger.error(
        `Error fetching project details for ${name}:`,
        (error as Error).message,
      );
      throw new InternalServerErrorException('Failed to fetch project details');
    }
  }

  /**
   * Generates analytical insights and metadata for a repository.
   * Includes commit activity, release info, and derived badges.
   */
  async getProjectInsights(name: string) {
    // Validate repository name format (alphanumeric, hyphens, underscores)
    if (!name || !/^[a-zA-Z0-9-_\.]+$/.test(name)) {
      throw new BadRequestException('Invalid project name provided');
    }

    const cacheKey = `project_insights_v2_${name}`;
    const cached = this.cacheService.get(cacheKey);
    if (cached) return cached;

    try {
      const [project, activity, release, languages] = await Promise.all([
        this.githubService.getRepo(name),
        this.githubService.getCommitActivity(name),
        this.githubService.getLatestRelease(name),
        this.githubService.getRepoLanguages(name),
      ]);

      if (!project) {
        throw new NotFoundException(`Project ${name} not found`);
      }

      // Calculate Derived Badges
      const now = new Date().getTime();
      const createdAt = new Date(project.created_at).getTime();
      const pushedAt = new Date(project.pushed_at).getTime();

      const ageInYears = (now - createdAt) / (365 * 24 * 3600 * 1000);
      const maturity =
        project.stargazers_count > MATURITY_MIN_STARS &&
        ageInYears > MATURITY_MIN_AGE_YEARS
          ? 'Mature'
          : 'Incubating';

      const daysSincePush = (now - pushedAt) / (24 * 3600 * 1000);
      const maintenance =
        daysSincePush < MAINTENANCE_STALE_DAYS ? 'Active' : 'Stale';

      const languageCount = Object.keys(languages || {}).length;
      const isPolyglot = languageCount > POLYGLOT_MIN_LANGUAGES;

      const last4Weeks =
        activity && Array.isArray(activity) ? activity.slice(-4) : [];
      const recentCommits = last4Weeks.reduce(
        (acc, week) => acc + (week.total || 0),
        0,
      );
      let activityLevel = 'Low';
      if (recentCommits > ACTIVITY_HIGH_COMMITS) activityLevel = 'High';
      else if (recentCommits > 0) activityLevel = 'Medium';

      const openIssues = project.open_issues_count || 0;
      const issuesPerYear = openIssues / Math.max(ageInYears, 1);
      const healthStatus =
        issuesPerYear < HEALTH_HEALTHY_ISSUES_PER_YEAR
          ? 'Healthy'
          : issuesPerYear < HEALTH_MODERATE_ISSUES_PER_YEAR
            ? 'Moderate'
            : 'Busy';

      const sizeInMB = ((project.size as number) || 0) / 1024;
      const sizeLabel =
        sizeInMB > SIZE_LARGE_THRESHOLD_MB ? 'Large' : 'Compact';

      // 7. Latest Release Formatting
      let releaseRecency = 'Rolling';
      if (release && release.published_at) {
        const publishedDate = new Date(release.published_at).getTime();
        const diffDays = Math.floor((now - publishedDate) / (24 * 3600 * 1000));
        releaseRecency = diffDays === 0 ? 'Today' : `${diffDays} days ago`;
      }

      const result = {
        commit_activity: activity || [],
        latest_release: release,
        badges: {
          maturity: {
            label: maturity,
            description:
              maturity === 'Mature'
                ? 'Project is over 1 year old and has significant community interest (> 50 stars).'
                : 'Project is in early stages of development and growth.',
          },
          maintenance: {
            label: maintenance,
            description:
              maintenance === 'Active'
                ? `Actively maintained with recent pushes within the last ${MAINTENANCE_STALE_DAYS} days.`
                : `No recent pushes detected in the last ${MAINTENANCE_STALE_DAYS} days.`,
          },
          complexity: {
            label: isPolyglot ? 'Polyglot' : 'Focused',
            description: isPolyglot
              ? 'Multi-language project showing high technical diversity.'
              : 'Specialized project focused on a small set of core languages.',
          },
          activity_level: {
            label: activityLevel,
            description: `Activity based on commit frequency: ${recentCommits} commits in the last 4 weeks.`,
          },
        },
        stats: {
          age_years: parseFloat(ageInYears.toFixed(1)),
          recent_commits: recentCommits,
          total_languages: languageCount,
          open_issues: openIssues,
          health: healthStatus,
          size_mb: parseFloat(sizeInMB.toFixed(1)),
          size_label: sizeLabel,
          release_recency: releaseRecency,
        },
      };

      this.cacheService.set(cacheKey, result, INSIGHTS_CACHE_TTL);
      return result;
    } catch (error: unknown) {
      if (error instanceof NotFoundException) throw error;
      this.logger.error(
        `Error generating insights for ${name}:`,
        (error as Error).message,
      );
      throw new InternalServerErrorException('Failed to generate insights');
    }
  }

  /**
   * Returns the README as HTML rendered by GitHub, or null when there is none.
   */
  async getProjectReadme(name: string): Promise<{ html: string | null }> {
    if (!name || !/^[a-zA-Z0-9-_\.]+$/.test(name)) {
      throw new BadRequestException('Invalid project name provided');
    }

    try {
      return { html: await this.githubService.getRepoReadme(name) };
    } catch (error: unknown) {
      this.logger.error(
        `Error fetching README for ${name}:`,
        (error as Error).message,
      );
      throw new InternalServerErrorException('Failed to fetch README');
    }
  }

  /**
   * Fetches contributors for a repository, enriched with per-user PR and issue stats.
   * Cross-references the repo's PRs and issues to compute merged/closed/open PR counts,
   * issue count, and total commits per contributor.
   */
  async getProjectContributors(name: string) {
    if (!name || !/^[a-zA-Z0-9-_\.]+$/.test(name)) {
      throw new BadRequestException('Invalid project name provided');
    }

    const cacheKey = `project_contributors_enriched_${name}`;
    const cached = this.cacheService.get(cacheKey);
    if (cached) return cached;

    try {
      const [contributors, pulls, issues] = await Promise.all([
        this.githubService.getRepoContributors(this.githubService.org, name),
        this.githubService.getRepoPulls(name).catch(() => []),
        this.githubService
          .getRepoIssues(this.githubService.org, name, 'all')
          .catch(() => []),
      ]);

      const pureIssues = issues.filter((i: any) => !i.pull_request);

      const enriched = contributors.map((contributor: any) => {
        const login = contributor.login;

        const userPrs = pulls.filter((pr: any) => pr.user?.login === login);
        const mergedPrs = userPrs.filter((pr: any) => pr.merged_at).length;
        const closedPrs = userPrs.filter(
          (pr: any) => pr.state === 'closed' && !pr.merged_at,
        ).length;
        const openPrs = userPrs.filter((pr: any) => pr.state === 'open').length;

        const userIssues = pureIssues.filter(
          (i: any) => i.user?.login === login,
        ).length;

        return {
          ...contributor,
          merged_prs: mergedPrs,
          closed_prs: closedPrs,
          open_prs: openPrs,
          issues_created: userIssues,
        };
      });

      this.cacheService.set(cacheKey, enriched, CACHE_TTL);
      return enriched;
    } catch (error) {
      this.logger.error(
        `Error fetching contributors for ${name}:`,
        (error as Error).message,
      );
      throw new InternalServerErrorException('Failed to fetch contributors');
    }
  }

  /**
   * Searches repositories from the cached full list using in-memory filtering.
   * Matches against name and description, avoiding extra GitHub Search API calls.
   */
  async searchProjects(
    query: string,
    page = 1,
    limit = 10,
    filters: ProjectFilters = {},
  ) {
    if (!query) {
      throw new BadRequestException('Search query is required');
    }

    const normalizedQuery = query.toLowerCase();
    const cacheKey = `projects_search_${normalizedQuery}_p${page}_pp${limit}${this.filterKey(filters)}`;
    const cached = this.cacheService.get<{
      total: number;
      page: number;
      limit: number;
      repositories: any[];
    }>(cacheKey);
    if (cached) return cached;

    try {
      const allRepos = await this.githubService.getAllOrgReposSorted();

      const filtered = this.applyRepoFilters(allRepos, filters).filter(
        (repo) => {
          const name = repo.name.toLowerCase();
          const desc = (repo.description || '').toLowerCase();
          return (
            name.includes(normalizedQuery) || desc.includes(normalizedQuery)
          );
        },
      );

      const total = filtered.length;
      const startIndex = (page - 1) * limit;
      const pageRepos = filtered.slice(startIndex, startIndex + limit);

      const enriched = await this.enrichWithPullCounts(pageRepos);

      const result = { total, page, limit, repositories: enriched };
      this.cacheService.set(cacheKey, result, CACHE_TTL);
      return result;
    } catch (error) {
      this.logger.error(
        'Error searching repositories:',
        (error as Error).message,
      );
      throw new InternalServerErrorException('Failed to search projects');
    }
  }

  /**
   * Open, unassigned, beginner-labelled issues across the org, newest first.
   */
  async getBeginnerIssues(): Promise<BeginnerIssuesResponse> {
    const cacheKey = 'beginner_issues_list';
    const cached = this.cacheService.get<BeginnerIssuesResponse>(cacheKey);
    if (cached) return cached;

    try {
      const { total_count, items } =
        await this.githubService.searchBeginnerIssues();

      const issues: BeginnerIssue[] = items.map((item) => ({
        title: item.title,
        url: item.html_url,
        number: item.number,
        repo: String(item.repository_url || '')
          .split('/')
          .pop(),
        labels: (item.labels || []).map((label) => ({
          name: label.name,
          color: label.color,
        })),
        comments: item.comments ?? 0,
        createdAt: item.created_at,
      }));

      const result = { total: total_count, issues };
      this.cacheService.set(cacheKey, result, CACHE_TTL);
      return result;
    } catch (error) {
      this.logger.error(
        'Error fetching beginner issues:',
        error.response?.data || error.message,
      );
      throw new InternalServerErrorException('Failed to fetch beginner issues');
    }
  }

  private async enrichWithPullCounts(
    repos: GithubRepo[],
  ): Promise<GithubRepo[]> {
    if (repos.length === 0) return [];

    const repoNames = repos.map((r) => r.name);
    try {
      const countsMap =
        await this.githubGraphqlService.getBulkPullCounts(repoNames);
      return repos.map((repo) => ({
        ...repo,
        pull_requests: countsMap[repo.name] ?? 0,
      }));
    } catch (error: any) {
      this.logger.error(
        `Error enriching with pull counts in bulk: ${error.message}`,
      );
      return repos.map((repo) => ({ ...repo, pull_requests: 0 }));
    }
  }
}

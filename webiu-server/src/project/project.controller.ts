import {
  Controller,
  Get,
  Post,
  Query,
  Header,
  Param,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ProjectService, ProjectFilters } from './project.service';
import { RepositorySyncService } from './repository-sync.service';
import { AdminGuard } from '../auth/guards/admin.guard';

/** Trims a filter value, caps it at 50 characters and drops it when empty. */
function filterParam(value?: string): string | undefined {
  const trimmed = (value ?? '').trim().slice(0, 50);
  return trimmed || undefined;
}

function toFilters(language?: string, topic?: string): ProjectFilters {
  return { language: filterParam(language), topic: filterParam(topic) };
}

@Controller('api/v1/projects')
@Throttle({ default: { ttl: 60000, limit: 20 } })
export class ProjectController {
  constructor(
    private projectService: ProjectService,
    private repositorySyncService: RepositorySyncService,
  ) {}

  @Post('sync')
  @UseGuards(AdminGuard)
  async syncRepositories() {
    const failedContributorRefreshes =
      await this.repositorySyncService.syncRepositories();
    if (failedContributorRefreshes.length > 0) {
      return {
        success: false,
        message: `Repositories synchronized, but contributors could not be refreshed for: ${failedContributorRefreshes.join(', ')}`,
      };
    }
    return { success: true, message: 'Repositories synchronized successfully' };
  }

  @Get()
  @Header('Cache-Control', 'public, max-age=300')
  async getAllProjects(
    @Query('page') page: string = '1',
    @Query('limit') limit: string = '10',
    @Query('language') language?: string,
    @Query('topic') topic?: string,
  ) {
    const pageNum = Math.max(1, parseInt(page as any, 10) || 1);
    const limitNum = Math.min(
      100,
      Math.max(1, parseInt(limit as any, 10) || 10),
    );
    return this.projectService.getAllProjects(
      pageNum,
      limitNum,
      toFilters(language, topic),
    );
  }

  /**
   * GET /api/v1/projects/search?q=...&page=1&limit=10
   * Searches repositories using in-memory filtering of cached org repos.
   * Must be declared before :name to avoid being captured by the wildcard.
   */
  @Get('search')
  @Header('Cache-Control', 'public, max-age=300')
  async searchProjects(
    @Query('q') query: string,
    @Query('page') page: string = '1',
    @Query('limit') limit: string = '10',
    @Query('language') language?: string,
    @Query('topic') topic?: string,
  ) {
    if (!query) {
      return { total: 0, page: 1, limit: 10, repositories: [] };
    }

    const pageNum = Math.max(1, parseInt(page as any, 10) || 1);
    const limitNum = Math.min(
      100,
      Math.max(1, parseInt(limit as any, 10) || 10),
    );
    return this.projectService.searchProjects(
      query,
      pageNum,
      limitNum,
      toFilters(language, topic),
    );
  }

  /**
   * GET /api/v1/projects/filters
   * Languages and topics used across the org, with repo counts.
   * Must be declared before :name to avoid being captured by the wildcard.
   */
  @Get('filters')
  @Header('Cache-Control', 'public, max-age=300')
  async getProjectFilters() {
    return this.projectService.getProjectFilters();
  }

  @Get('tech-stack/:repo')
  @Header('Cache-Control', 'public, max-age=300')
  async getRepoTechStack(@Param('repo') repo: string) {
    return this.projectService.getRepoTechStack(repo);
  }

  /**
   * GET /api/v1/projects/:name
   * Returns metadata and tech stack for a specific project.
   */
  @Get(':name')
  @Header('Cache-Control', 'public, max-age=300')
  async getProjectByName(@Param('name') name: string) {
    return this.projectService.getProjectByName(name);
  }

  /**
   * GET /api/v1/projects/:name/insights
   * Returns analytical insights, badges, and commit activity for a project.
   */
  @Get(':name/insights')
  @Header('Cache-Control', 'public, max-age=300')
  async getProjectInsights(@Param('name') name: string) {
    return this.projectService.getProjectInsights(name);
  }

  /**
   * GET /api/v1/projects/:name/readme
   * Returns the project's README as HTML, or null when it has none.
   */
  @Get(':name/readme')
  @Header('Cache-Control', 'public, max-age=300')
  async getProjectReadme(@Param('name') name: string) {
    return this.projectService.getProjectReadme(name);
  }

  /**
   * GET /api/v1/projects/:name/contributors
   * Returns the list of contributors for a project.
   */
  @Get(':name/contributors')
  @Header('Cache-Control', 'public, max-age=300')
  async getProjectContributors(@Param('name') name: string) {
    return this.projectService.getProjectContributors(name);
  }
}

@Controller('api/v1/issues')
export class IssuesController {
  constructor(private projectService: ProjectService) {}

  @Get('issuesAndPr')
  @Header('Cache-Control', 'public, max-age=300')
  async getIssuesAndPr(@Query('org') org: string, @Query('repo') repo: string) {
    return this.projectService.getIssuesAndPr(org, repo);
  }

  /**
   * GET /api/v1/issues/beginner
   * Open, unassigned issues labelled as beginner friendly across the org.
   */
  @Get('beginner')
  @Header('Cache-Control', 'public, max-age=300')
  async getBeginnerIssues() {
    return this.projectService.getBeginnerIssues();
  }
}

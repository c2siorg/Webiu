import { Test, TestingModule } from '@nestjs/testing';
import {
  InternalServerErrorException,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ProjectService } from './project.service';
import { GithubService } from '../github/github.service';
import { GithubGraphqlService } from '../github/github.graphql.service';
import { CacheService } from '../common/cache.service';

describe('ProjectService', () => {
  let service: ProjectService;
  let cacheService: CacheService;

  const mockGithubService = {
    org: 'c2siorg',
    getAllOrgReposSorted: jest.fn(),
    getRepoPullCount: jest.fn(),
    getRepoPulls: jest.fn(),
    getRepoIssues: jest.fn(),
    getRepo: jest.fn(),
    getRepoLanguages: jest.fn(),
    getCommitActivity: jest.fn(),
    getLatestRelease: jest.fn(),
    searchBeginnerIssues: jest.fn(),
  };

  const mockGithubGraphqlService = {
    getBulkPullCounts: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProjectService,
        CacheService,
        { provide: GithubService, useValue: mockGithubService },
        { provide: GithubGraphqlService, useValue: mockGithubGraphqlService },
        { provide: ConfigService, useValue: { get: jest.fn() } },
      ],
    }).compile();

    service = module.get<ProjectService>(ProjectService);
    cacheService = module.get<CacheService>(CacheService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    cacheService.clear();
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getAllProjects', () => {
    it('should return { repositories } with pull request counts using native pagination', async () => {
      mockGithubService.getAllOrgReposSorted.mockResolvedValue([
        { name: 'repo1' },
        { name: 'repo2' },
      ]);
      mockGithubGraphqlService.getBulkPullCounts.mockResolvedValue({
        repo1: 2,
        repo2: 1,
      });

      const result = await service.getAllProjects(1, 10);

      expect(result.total).toBe(2);
      expect(result.repositories).toHaveLength(2);
      expect(result.repositories[0].pull_requests).toBe(2);
      expect(result.repositories[1].pull_requests).toBe(1);
      expect(mockGithubService.getAllOrgReposSorted).toHaveBeenCalledTimes(1);
    });

    it('should cache the response per page/limit', async () => {
      mockGithubService.getAllOrgReposSorted.mockResolvedValue([
        { name: 'repo1' },
      ]);
      mockGithubGraphqlService.getBulkPullCounts.mockResolvedValue({
        repo1: 0,
      });

      await service.getAllProjects(1, 10);
      await service.getAllProjects(1, 10);

      // Only called once due to cache
      expect(mockGithubService.getAllOrgReposSorted).toHaveBeenCalledTimes(1);
    });

    it('should handle PR fetch errors gracefully per repo', async () => {
      mockGithubService.getAllOrgReposSorted.mockResolvedValue([
        { name: 'repo1' },
        { name: 'repo2' },
      ]);
      mockGithubGraphqlService.getBulkPullCounts.mockRejectedValue(
        new Error('fail'),
      );

      const result = await service.getAllProjects(1, 10);

      expect(result.repositories[0].pull_requests).toBe(0);
      expect(result.repositories[1].pull_requests).toBe(0);
    });

    it('should throw InternalServerErrorException on total failure', async () => {
      mockGithubService.getAllOrgReposSorted.mockRejectedValue(
        new Error('API error'),
      );

      await expect(service.getAllProjects(1, 10)).rejects.toThrow(
        InternalServerErrorException,
      );
    });
  });

  describe('getBeginnerIssues', () => {
    const rawIssue = {
      title: 'Add alt text to images',
      html_url: 'https://github.com/c2siorg/Webiu/issues/42',
      number: 42,
      repository_url: 'https://api.github.com/repos/c2siorg/Webiu',
      labels: [{ name: 'good first issue', color: '7057ff', id: 9 }],
      comments: 2,
      created_at: '2026-12-01T10:00:00Z',
      body: 'should not be returned',
      user: { login: 'someone' },
    };

    it('should map search results to a trimmed payload', async () => {
      mockGithubService.searchBeginnerIssues.mockResolvedValue({
        total_count: 1,
        items: [rawIssue],
      });

      await expect(service.getBeginnerIssues()).resolves.toEqual({
        total: 1,
        issues: [
          {
            title: 'Add alt text to images',
            url: 'https://github.com/c2siorg/Webiu/issues/42',
            number: 42,
            repo: 'Webiu',
            labels: [{ name: 'good first issue', color: '7057ff' }],
            comments: 2,
            createdAt: '2026-12-01T10:00:00Z',
          },
        ],
      });
    });

    it('should cache the result', async () => {
      mockGithubService.searchBeginnerIssues.mockResolvedValue({
        total_count: 0,
        items: [],
      });

      await service.getBeginnerIssues();
      await service.getBeginnerIssues();

      expect(mockGithubService.searchBeginnerIssues).toHaveBeenCalledTimes(1);
    });

    it('should throw InternalServerErrorException when GitHub fails', async () => {
      mockGithubService.searchBeginnerIssues.mockRejectedValue(
        new Error('boom'),
      );

      await expect(service.getBeginnerIssues()).rejects.toThrow(
        InternalServerErrorException,
      );
    });
  });

  describe('getIssuesAndPr', () => {
    it('should return issue and PR counts', async () => {
      mockGithubService.getRepoIssues.mockResolvedValue([
        { id: 1 },
        { id: 2, pull_request: {} },
        { id: 3 },
      ]);

      const result = await service.getIssuesAndPr('c2siorg', 'repo1');
      expect(result).toEqual({ issues: 2, pullRequests: 1 });
    });

    it('should cache the result', async () => {
      mockGithubService.getRepoIssues.mockResolvedValue([]);

      await service.getIssuesAndPr('c2siorg', 'repo1');
      await service.getIssuesAndPr('c2siorg', 'repo1');

      expect(mockGithubService.getRepoIssues).toHaveBeenCalledTimes(1);
    });

    it('should throw BadRequestException when org is missing', async () => {
      await expect(service.getIssuesAndPr('', 'repo1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw BadRequestException when repo is missing', async () => {
      await expect(service.getIssuesAndPr('c2siorg', '')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw InternalServerErrorException on API error', async () => {
      mockGithubService.getRepoIssues.mockRejectedValue(new Error('fail'));
      await expect(service.getIssuesAndPr('c2siorg', 'repo1')).rejects.toThrow(
        InternalServerErrorException,
      );
    });
  });

  describe('project filters', () => {
    const repos = [
      { name: 'web', language: 'TypeScript', topics: ['gsoc', 'angular'] },
      { name: 'ml', language: 'Python', topics: ['GSoC', 'GSoC', 'ml'] },
      { name: 'api', language: 'TypeScript', topics: [] },
      { name: 'docs', language: null, topics: ['docs'] },
    ];

    beforeEach(() => {
      mockGithubService.getAllOrgReposSorted.mockResolvedValue(repos);
      mockGithubGraphqlService.getBulkPullCounts.mockResolvedValue({});
    });

    it('should filter by language (case-insensitive) before paginating', async () => {
      const result = await service.getAllProjects(1, 1, {
        language: 'typescript',
      });

      expect(result.total).toBe(2);
      expect(result.repositories.map((r) => r.name)).toEqual(['web']);

      const page2 = await service.getAllProjects(2, 1, {
        language: 'typescript',
      });
      expect(page2.repositories.map((r) => r.name)).toEqual(['api']);
    });

    it('should filter by topic (case-insensitive) and combine with language', async () => {
      const byTopic = await service.getAllProjects(1, 10, { topic: 'gsoc' });
      expect(byTopic.repositories.map((r) => r.name)).toEqual(['web', 'ml']);

      const both = await service.getAllProjects(1, 10, {
        topic: 'gsoc',
        language: 'Python',
      });
      expect(both.repositories.map((r) => r.name)).toEqual(['ml']);
    });

    it('should cache filtered and unfiltered results separately', async () => {
      const all = await service.getAllProjects(1, 10);
      const filtered = await service.getAllProjects(1, 10, {
        language: 'Python',
      });

      expect(all.total).toBe(4);
      expect(filtered.total).toBe(1);
    });

    it('should apply filters to search results', async () => {
      const result = await service.searchProjects('a', 1, 10, {
        language: 'TypeScript',
      });

      expect(result.repositories.map((r) => r.name)).toEqual(['api']);
    });

    it('should list languages and topics with counts, most common first', async () => {
      const result = await service.getProjectFilters();

      expect(result.languages).toEqual([
        { name: 'TypeScript', count: 2 },
        { name: 'Python', count: 1 },
      ]);
      expect(result.topics).toEqual([
        { name: 'gsoc', count: 2 },
        { name: 'angular', count: 1 },
        { name: 'docs', count: 1 },
        { name: 'ml', count: 1 },
      ]);
    });

    it('should cache the filter options', async () => {
      await service.getProjectFilters();
      await service.getProjectFilters();

      expect(mockGithubService.getAllOrgReposSorted).toHaveBeenCalledTimes(1);
    });

    it('should throw InternalServerErrorException when GitHub fails', async () => {
      mockGithubService.getAllOrgReposSorted.mockRejectedValue(
        new Error('boom'),
      );

      await expect(service.getProjectFilters()).rejects.toThrow(
        InternalServerErrorException,
      );
    });
  });

  describe('getRepoTechStack', () => {
    it('should return languages array', async () => {
      mockGithubService.getRepoLanguages.mockResolvedValue({
        TypeScript: 12345,
        JavaScript: 6789,
      });

      const result = await service.getRepoTechStack('repo1');
      expect(result).toEqual({ languages: ['TypeScript', 'JavaScript'] });
    });

    it('should cache the result', async () => {
      mockGithubService.getRepoLanguages.mockResolvedValue({ TypeScript: 1 });

      await service.getRepoTechStack('repo1');
      await service.getRepoTechStack('repo1');

      expect(mockGithubService.getRepoLanguages).toHaveBeenCalledTimes(1);
    });

    it('should throw BadRequestException when repoName is empty', async () => {
      await expect(service.getRepoTechStack('')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw InternalServerErrorException on API error', async () => {
      mockGithubService.getRepoLanguages.mockRejectedValue(
        new Error('API error'),
      );
      await expect(service.getRepoTechStack('repo1')).rejects.toThrow(
        InternalServerErrorException,
      );
    });
  });

  describe('getProjectByName', () => {
    it('should return enriched project metadata', async () => {
      mockGithubService.getRepo.mockResolvedValue({
        name: 'Webiu',
        stargazers_count: 100,
      });
      mockGithubService.getRepoLanguages.mockResolvedValue({
        TypeScript: 50000,
        HTML: 20000,
      });
      mockGithubService.getRepoPulls.mockResolvedValue([{ id: 1 }, { id: 2 }]);

      const result = await service.getProjectByName('Webiu');

      expect(result).toEqual({
        name: 'Webiu',
        stargazers_count: 100,
        languages: { TypeScript: 50000, HTML: 20000 },
        pull_requests: 2,
      });
    });

    it('should cache the enriched result', async () => {
      mockGithubService.getRepo.mockResolvedValue({ name: 'Webiu' });
      mockGithubService.getRepoLanguages.mockResolvedValue({});
      mockGithubService.getRepoPulls.mockResolvedValue([]);

      await service.getProjectByName('Webiu');
      await service.getProjectByName('Webiu');

      expect(mockGithubService.getRepo).toHaveBeenCalledTimes(1);
    });

    it('should throw BadRequestException for invalid names', async () => {
      await expect(service.getProjectByName('')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.getProjectByName('repo name!')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.getProjectByName('../etc')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw NotFoundException when repo is null', async () => {
      mockGithubService.getRepo.mockResolvedValue(null);

      await expect(service.getProjectByName('nonexistent')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should handle PR fetch failure gracefully', async () => {
      mockGithubService.getRepo.mockResolvedValue({ name: 'Webiu' });
      mockGithubService.getRepoLanguages.mockResolvedValue({});
      mockGithubService.getRepoPulls.mockRejectedValue(new Error('fail'));

      const result = (await service.getProjectByName('Webiu')) as any;
      expect(result.pull_requests).toBe(0);
    });

    it('should throw InternalServerErrorException on unexpected errors', async () => {
      mockGithubService.getRepo.mockRejectedValue(new Error('Server error'));

      await expect(service.getProjectByName('Webiu')).rejects.toThrow(
        InternalServerErrorException,
      );
    });

    it('should exclude open PRs from open_issues_count (98 issues, 120 PRs -> 98)', async () => {
      const items = [
        ...Array.from({ length: 98 }, (_, i) => ({ id: i + 1 })),
        ...Array.from({ length: 120 }, (_, i) => ({
          id: i + 1000,
          pull_request: {},
        })),
      ];
      mockGithubService.getRepo.mockResolvedValue({
        name: 'Webiu',
        open_issues_count: 218,
      });
      mockGithubService.getRepoLanguages.mockResolvedValue({});
      mockGithubService.getRepoPulls.mockResolvedValue([]);
      mockGithubService.getRepoIssues.mockResolvedValue(items);

      const result = (await service.getProjectByName('Webiu')) as any;

      expect(result.open_issues_count).toBe(98);
      expect(mockGithubService.getRepoIssues).toHaveBeenCalledWith(
        'c2siorg',
        'Webiu',
      );
    });

    it('should return 0 open issues when all open items are PRs (0 issues, 15 PRs -> 0)', async () => {
      const items = Array.from({ length: 15 }, (_, i) => ({
        id: i + 1,
        pull_request: {},
      }));
      mockGithubService.getRepo.mockResolvedValue({
        name: 'Webiu',
        open_issues_count: 15,
      });
      mockGithubService.getRepoLanguages.mockResolvedValue({});
      mockGithubService.getRepoPulls.mockResolvedValue([]);
      mockGithubService.getRepoIssues.mockResolvedValue(items);

      const result = (await service.getProjectByName('Webiu')) as any;

      expect(result.open_issues_count).toBe(0);
    });

    it('should return all open issues when there are no open PRs (25 issues, 0 PRs -> 25)', async () => {
      const items = Array.from({ length: 25 }, (_, i) => ({ id: i + 1 }));
      mockGithubService.getRepo.mockResolvedValue({
        name: 'Webiu',
        open_issues_count: 25,
      });
      mockGithubService.getRepoLanguages.mockResolvedValue({});
      mockGithubService.getRepoPulls.mockResolvedValue([]);
      mockGithubService.getRepoIssues.mockResolvedValue(items);

      const result = (await service.getProjectByName('Webiu')) as any;

      expect(result.open_issues_count).toBe(25);
    });

    it('should fall back to project open_issues_count when getRepoIssues fails', async () => {
      mockGithubService.getRepo.mockResolvedValue({
        name: 'Webiu',
        open_issues_count: 218,
      });
      mockGithubService.getRepoLanguages.mockResolvedValue({});
      mockGithubService.getRepoPulls.mockResolvedValue([]);
      mockGithubService.getRepoIssues.mockRejectedValue(new Error('API error'));

      const result = (await service.getProjectByName('Webiu')) as any;

      expect(result.open_issues_count).toBe(218);
    });
  });

  describe('getProjectInsights', () => {
    const oneYearAgo = () =>
      new Date(Date.now() - 365 * 24 * 3600 * 1000).toISOString();

    const makeItems = (issues: number, prs: number) => [
      ...Array.from({ length: issues }, (_, i) => ({ id: i + 1 })),
      ...Array.from({ length: prs }, (_, i) => ({
        id: i + 10000,
        pull_request: {},
      })),
    ];

    beforeEach(() => {
      mockGithubService.getCommitActivity.mockResolvedValue([]);
      mockGithubService.getLatestRelease.mockResolvedValue(null);
      mockGithubService.getRepoLanguages.mockResolvedValue({ TypeScript: 100 });
    });

    it('should use actual open issues excluding PRs (98 issues, 120 PRs -> 98)', async () => {
      mockGithubService.getRepo.mockResolvedValue({
        name: 'Webiu',
        stargazers_count: 10,
        open_issues_count: 218,
        size: 1024,
        created_at: oneYearAgo(),
        pushed_at: new Date().toISOString(),
      });
      mockGithubService.getRepoIssues.mockResolvedValue(makeItems(98, 120));

      const result = (await service.getProjectInsights('Webiu')) as any;

      expect(result.stats.open_issues).toBe(98);
      expect(result.stats.health).toBe('Busy');
    });

    it('should classify health as Healthy when open PRs are high but open issues are low', async () => {
      mockGithubService.getRepo.mockResolvedValue({
        name: 'Webiu',
        stargazers_count: 10,
        open_issues_count: 218,
        size: 1024,
        created_at: oneYearAgo(),
        pushed_at: new Date().toISOString(),
      });
      mockGithubService.getRepoIssues.mockResolvedValue(makeItems(2, 216));

      const result = (await service.getProjectInsights('Webiu')) as any;

      expect(result.stats.open_issues).toBe(2);
      expect(result.stats.health).toBe('Healthy');
    });

    it('should classify health as Moderate based on actual open issues excluding PRs', async () => {
      mockGithubService.getRepo.mockResolvedValue({
        name: 'Webiu',
        stargazers_count: 10,
        open_issues_count: 110,
        size: 1024,
        created_at: oneYearAgo(),
        pushed_at: new Date().toISOString(),
      });
      mockGithubService.getRepoIssues.mockResolvedValue(makeItems(10, 100));

      const result = (await service.getProjectInsights('Webiu')) as any;

      expect(result.stats.open_issues).toBe(10);
      expect(result.stats.health).toBe('Moderate');
    });

    it('should return 0 open issues when only PRs are open (0 issues, 15 PRs -> 0)', async () => {
      mockGithubService.getRepo.mockResolvedValue({
        name: 'Webiu',
        stargazers_count: 10,
        open_issues_count: 15,
        size: 1024,
        created_at: oneYearAgo(),
        pushed_at: new Date().toISOString(),
      });
      mockGithubService.getRepoIssues.mockResolvedValue(makeItems(0, 15));

      const result = (await service.getProjectInsights('Webiu')) as any;

      expect(result.stats.open_issues).toBe(0);
      expect(result.stats.health).toBe('Healthy');
    });

    it('should return exact issue count when there are no PRs (25 issues, 0 PRs -> 25)', async () => {
      mockGithubService.getRepo.mockResolvedValue({
        name: 'Webiu',
        stargazers_count: 10,
        open_issues_count: 25,
        size: 1024,
        created_at: oneYearAgo(),
        pushed_at: new Date().toISOString(),
      });
      mockGithubService.getRepoIssues.mockResolvedValue(makeItems(25, 0));

      const result = (await service.getProjectInsights('Webiu')) as any;

      expect(result.stats.open_issues).toBe(25);
      expect(result.stats.health).toBe('Busy');
    });

    it('should reuse cached issues/PR counts between getProjectByName and getProjectInsights', async () => {
      mockGithubService.getRepo.mockResolvedValue({
        name: 'Webiu',
        stargazers_count: 10,
        open_issues_count: 218,
        size: 1024,
        created_at: oneYearAgo(),
        pushed_at: new Date().toISOString(),
      });
      mockGithubService.getRepoPulls.mockResolvedValue([]);
      mockGithubService.getRepoIssues.mockResolvedValue(makeItems(98, 120));

      await service.getProjectByName('Webiu');
      await service.getProjectInsights('Webiu');

      expect(mockGithubService.getRepoIssues).toHaveBeenCalledTimes(1);
    });

    it('should fall back to project open_issues_count when getRepoIssues fails', async () => {
      mockGithubService.getRepo.mockResolvedValue({
        name: 'Webiu',
        stargazers_count: 10,
        open_issues_count: 218,
        size: 1024,
        created_at: oneYearAgo(),
        pushed_at: new Date().toISOString(),
      });
      mockGithubService.getRepoIssues.mockRejectedValue(new Error('API error'));

      const result = (await service.getProjectInsights('Webiu')) as any;

      expect(result.stats.open_issues).toBe(218);
      expect(result.stats.health).toBe('Busy');
    });
  });
});

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { GithubService } from './github.service';
import { CacheService } from '../common/cache.service';
import axios, { AxiosError } from 'axios';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

function createAxiosError(message: string, status: number): AxiosError {
  const err = Object.create(AxiosError.prototype) as AxiosError;
  err.message = message;
  err.name = 'AxiosError';
  err.response = {
    status,
    data: {},
    statusText: '',
    headers: {},
    config: {},
  } as any;
  err.isAxiosError = true;
  return err;
}

describe('GithubService', () => {
  let service: GithubService;
  let cacheService: CacheService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GithubService,
        CacheService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'GITHUB_ACCESS_TOKEN') return 'test-token';
              return null;
            }),
          },
        },
      ],
    }).compile();

    service = module.get<GithubService>(GithubService);
    cacheService = module.get<CacheService>(CacheService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
    mockedAxios.get.mockReset();
    cacheService.clear();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('org', () => {
    it('should return the organization name', () => {
      expect(service.org).toBe('c2siorg');
    });
  });

  describe('getOrgRepos', () => {
    it('should fetch repos and cache them', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        data: [{ name: 'repo1' }, { name: 'repo2' }],
      });

      const result = await service.getOrgRepos();
      expect(result).toHaveLength(2);

      // Second call should use cache (no extra axios call)
      const result2 = await service.getOrgRepos();
      expect(result2).toHaveLength(2);
      expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    });

    it('should paginate through all pages', async () => {
      mockedAxios.get
        .mockResolvedValueOnce({ data: Array(100).fill({ name: 'repo' }) })
        .mockResolvedValueOnce({ data: [{ name: 'repo101' }] });

      const result = await service.getOrgRepos();
      expect(result).toHaveLength(101);
      expect(mockedAxios.get).toHaveBeenCalledTimes(2);
    });

    it('should propagate errors', async () => {
      mockedAxios.get.mockRejectedValue(new Error('API error'));
      await expect(service.getOrgRepos()).rejects.toThrow('API error');
    });
  });

  describe('getRepoPulls', () => {
    it('should fetch and cache pull requests', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        data: [{ id: 1, title: 'PR 1' }],
      });

      const result = await service.getRepoPulls('repo1');
      expect(result).toEqual([{ id: 1, title: 'PR 1' }]);

      // Cached
      await service.getRepoPulls('repo1');
      expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    });
  });

  describe('getRepoIssues', () => {
    it('should fetch and cache issues', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        data: [{ id: 1, title: 'Issue 1' }],
      });

      const result = await service.getRepoIssues('c2siorg', 'repo1');
      expect(result).toEqual([{ id: 1, title: 'Issue 1' }]);

      // Cached
      await service.getRepoIssues('c2siorg', 'repo1');
      expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    });

    it('caches open-only and all-state issue lists separately', async () => {
      const openIssue = { number: 1, state: 'open' };
      const closedIssue = { number: 2, state: 'closed' };
      mockedAxios.get.mockImplementation(async (url) => {
        const state = new URL(url).searchParams.get('state');
        return {
          data: state === 'all' ? [openIssue, closedIssue] : [openIssue],
        };
      });

      const readOpen = () => service.getRepoIssues('c2siorg', 'repo1');
      const readAll = () => service.getRepoIssues('c2siorg', 'repo1', 'all');

      await expect(readOpen()).resolves.toEqual([openIssue]);
      await expect(readAll()).resolves.toEqual([openIssue, closedIssue]);
      await expect(readOpen()).resolves.toEqual([openIssue]);
      await expect(readAll()).resolves.toEqual([openIssue, closedIssue]);
      expect(mockedAxios.get).toHaveBeenCalledTimes(2);
      expect(mockedAxios.get).toHaveBeenNthCalledWith(
        1,
        expect.stringContaining('/issues?state=open&'),
        expect.anything(),
      );
      expect(mockedAxios.get).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining('/issues?state=all&'),
        expect.anything(),
      );
    });
  });

  describe('getRepoContributorSnapshot', () => {
    const snapshot = [
      {
        id: 42,
        login: 'contributor',
        avatar_url: 'https://example.com/avatar',
        contributions: 7,
      },
    ];

    it('rejects a GitHub failure even after the preview returned an empty fallback', async () => {
      mockedAxios.get
        .mockRejectedValueOnce(createAxiosError('Preview API error', 503))
        .mockRejectedValueOnce(createAxiosError('Snapshot API error', 503));

      await expect(
        service.getRepoContributors('c2siorg', 'repo1'),
      ).resolves.toEqual([]);
      await expect(
        service.getRepoContributorSnapshot('c2siorg', 'repo1'),
      ).rejects.toMatchObject({
        message: 'Snapshot API error',
        response: { status: 503 },
      });
    });

    it('keeps the last ETag through a failure and accepts a later revalidation', async () => {
      const now = Date.now();
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
      mockedAxios.get
        .mockResolvedValueOnce({
          status: 200,
          data: snapshot,
          headers: { etag: 'v1' },
        })
        .mockRejectedValueOnce(createAxiosError('Snapshot API error', 503))
        .mockResolvedValueOnce({ status: 304 });

      await expect(
        service.getRepoContributorSnapshot('c2siorg', 'repo1'),
      ).resolves.toEqual(snapshot);
      clock.mockReturnValue(now + 301_000);

      await expect(
        service.getRepoContributorSnapshot('c2siorg', 'repo1'),
      ).rejects.toMatchObject({
        message: 'Snapshot API error',
        response: { status: 503 },
      });
      await expect(
        service.getRepoContributorSnapshot('c2siorg', 'repo1'),
      ).resolves.toEqual(snapshot);
      expect(mockedAxios.get).toHaveBeenLastCalledWith(
        expect.stringContaining('/contributors?per_page=100&page=1'),
        expect.objectContaining({
          headers: expect.objectContaining({ 'If-None-Match': 'v1' }),
        }),
      );
    });

    it('rejects malformed results and accepts a subsequent empty repository', async () => {
      mockedAxios.get
        .mockResolvedValueOnce({ status: 200, data: [{ login: 'invalid' }] })
        .mockResolvedValueOnce({ status: 204, data: '' });

      await expect(
        service.getRepoContributorSnapshot('c2siorg', 'repo1'),
      ).rejects.toThrow('Invalid GitHub contributor snapshot');
      await expect(
        service.getRepoContributorSnapshot('c2siorg', 'repo1'),
      ).resolves.toEqual([]);
    });
  });

  describe('getRepoContributors', () => {
    it('should fetch and cache contributors', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        data: [{ login: 'user1', contributions: 10, avatar_url: 'url' }],
      });

      const result = await service.getRepoContributors('c2siorg', 'repo1');
      expect(result).toHaveLength(1);

      // Cached
      await service.getRepoContributors('c2siorg', 'repo1');
      expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    });

    it('should return empty array on error', async () => {
      mockedAxios.get.mockRejectedValue(new Error('API error'));
      const result = await service.getRepoContributors('c2siorg', 'repo1');
      expect(result).toEqual([]);
    });
  });

  describe('getRepo', () => {
    it('should fetch and cache a single repository', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        data: { name: 'Webiu', full_name: 'c2siorg/Webiu' },
      });

      const result = await service.getRepo('Webiu');
      expect(result).toEqual({ name: 'Webiu', full_name: 'c2siorg/Webiu' });

      const result2 = await service.getRepo('Webiu');
      expect(result2).toEqual({ name: 'Webiu', full_name: 'c2siorg/Webiu' });
      expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    });

    it('should return null when repository is not found (404)', async () => {
      mockedAxios.get.mockRejectedValueOnce(createAxiosError('Not Found', 404));

      const result = await service.getRepo('nonexistent');
      expect(result).toBeNull();
    });

    it('should rethrow non-404 errors', async () => {
      mockedAxios.get.mockRejectedValueOnce(
        createAxiosError('Server Error', 500),
      );

      await expect(service.getRepo('Webiu')).rejects.toMatchObject({
        message: 'Server Error',
      });
    });

    it('should bypass cache and refresh stored entry when bypassCache is true', async () => {
      mockedAxios.get
        .mockResolvedValueOnce({
          data: { name: 'Webiu', private: false },
          headers: { etag: '"v1"' },
        })
        .mockResolvedValueOnce({
          data: { name: 'Webiu', private: true },
          headers: { etag: '"v2"' },
        });

      const initial = await service.getRepo('Webiu');
      expect(initial).toEqual({ name: 'Webiu', private: false });

      const refreshed = await service.getRepo('Webiu', true);
      expect(refreshed).toEqual({ name: 'Webiu', private: true });
      expect(mockedAxios.get).toHaveBeenCalledTimes(2);
      expect(mockedAxios.get).toHaveBeenNthCalledWith(
        2,
        'https://api.github.com/repos/c2siorg/Webiu',
        expect.objectContaining({
          headers: expect.not.objectContaining({
            'If-None-Match': expect.any(String),
          }),
        }),
      );

      const cachedAfterRefresh = await service.getRepo('Webiu');
      expect(cachedAfterRefresh).toEqual({ name: 'Webiu', private: true });
      expect(mockedAxios.get).toHaveBeenCalledTimes(2);
    });

    it('should evict stale cache and return null on 404 when bypassCache is true', async () => {
      mockedAxios.get
        .mockResolvedValueOnce({
          data: { name: 'Webiu', private: false },
        })
        .mockRejectedValueOnce(createAxiosError('Not Found', 404))
        .mockResolvedValueOnce({
          data: { name: 'Webiu', private: false },
        });

      await service.getRepo('Webiu');
      const result = await service.getRepo('Webiu', true);
      expect(result).toBeNull();

      await service.getRepo('Webiu');
      expect(mockedAxios.get).toHaveBeenCalledTimes(3);
    });
  });

  describe('getRepoReadme', () => {
    const url = 'https://api.github.com/repos/c2siorg/Webiu/readme';
    const cacheKey = 'readme_html_c2siorg_Webiu';

    it('should request rendered HTML and cache it', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        status: 200,
        data: '<h1>Webiu</h1>',
        headers: {},
      });

      await expect(service.getRepoReadme('Webiu')).resolves.toBe(
        '<h1>Webiu</h1>',
      );
      await expect(service.getRepoReadme('Webiu')).resolves.toBe(
        '<h1>Webiu</h1>',
      );

      expect(mockedAxios.get).toHaveBeenCalledTimes(1);
      expect(mockedAxios.get).toHaveBeenCalledWith(
        url,
        expect.objectContaining({
          headers: {
            Authorization: 'token test-token',
            Accept: 'application/vnd.github.html+json',
          },
        }),
      );
    });

    it('should not reuse a JSON response or ETag cached for the same URL', async () => {
      cacheService.set(
        `github_raw_get:${url}`,
        { content: 'IyBXZWJpdQ==' },
        300,
        '"same-etag"',
      );
      mockedAxios.get.mockResolvedValueOnce({
        status: 200,
        data: '<h1>Webiu</h1>',
        headers: { etag: '"same-etag"' },
      });

      await expect(service.getRepoReadme('Webiu')).resolves.toBe(
        '<h1>Webiu</h1>',
      );
      expect(mockedAxios.get.mock.calls[0][1].headers).not.toHaveProperty(
        'If-None-Match',
      );
    });

    it('should keep the Accept header when revalidating an expired copy', async () => {
      cacheService.set(cacheKey, '<h1>Webiu</h1>', -1, '"etag"');
      mockedAxios.get.mockResolvedValueOnce({ status: 304, headers: {} });

      await expect(service.getRepoReadme('Webiu')).resolves.toBe(
        '<h1>Webiu</h1>',
      );
      expect(mockedAxios.get.mock.calls[0][1].headers).toMatchObject({
        Accept: 'application/vnd.github.html+json',
        'If-None-Match': '"etag"',
      });
    });

    it('should return null on 404, even with an expired copy, and cache it', async () => {
      cacheService.set(cacheKey, '<h1>Deleted</h1>', -1, '"etag"');
      mockedAxios.get.mockRejectedValueOnce(createAxiosError('Not Found', 404));

      await expect(service.getRepoReadme('Webiu')).resolves.toBeNull();
      await expect(service.getRepoReadme('Webiu')).resolves.toBeNull();
      expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    });

    it('should rethrow other errors without caching them', async () => {
      mockedAxios.get.mockRejectedValueOnce(
        createAxiosError('Bad Gateway', 502),
      );
      await expect(service.getRepoReadme('Webiu')).rejects.toMatchObject({
        message: 'Bad Gateway',
      });

      mockedAxios.get.mockResolvedValueOnce({
        status: 200,
        data: '<h1>Webiu</h1>',
        headers: {},
      });
      await expect(service.getRepoReadme('Webiu')).resolves.toBe(
        '<h1>Webiu</h1>',
      );
    });
  });

  describe('getRepoLanguages', () => {
    it('should fetch and cache language breakdown', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        data: { TypeScript: 50000, JavaScript: 30000, HTML: 20000 },
      });

      const result = await service.getRepoLanguages('Webiu');
      expect(result).toEqual({
        TypeScript: 50000,
        JavaScript: 30000,
        HTML: 20000,
      });

      const result2 = await service.getRepoLanguages('Webiu');
      expect(result2).toEqual({
        TypeScript: 50000,
        JavaScript: 30000,
        HTML: 20000,
      });
      expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    });

    it('should return empty object on error', async () => {
      mockedAxios.get.mockRejectedValueOnce(new Error('API error'));

      const result = await service.getRepoLanguages('Webiu');
      expect(result).toEqual({});
    });
  });

  describe('searchUserIssues', () => {
    it('should fetch and cache user issues', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        data: { items: [{ id: 1 }] },
      });

      const result = await service.searchUserIssues('testuser');
      expect(result).toHaveLength(1);

      // Cached
      await service.searchUserIssues('testuser');
      expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    });

    it('should return empty array when no results', async () => {
      mockedAxios.get.mockResolvedValueOnce({ data: { items: [] } });
      const result = await service.searchUserIssues('testuser');
      expect(result).toEqual([]);
    });
  });

  describe('searchUserPullRequests', () => {
    it('should fetch and cache user PRs', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        data: { items: [{ id: 1, title: 'PR' }] },
      });

      const result = await service.searchUserPullRequests('testuser');
      expect(result).toEqual([{ id: 1, title: 'PR' }]);

      // Cached
      await service.searchUserPullRequests('testuser');
      expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    });
  });

  describe('getUserFollowersAndFollowing', () => {
    it('should use the user profile endpoint to return correct follower/following counts and cache them', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        data: { followers: 123, following: 456 },
      });

      const result = await service.getUserFollowersAndFollowing('TestUser');
      expect(result).toEqual({ followers: 123, following: 456 });

      // ✅ should call /users/:username (not /followers or /following list endpoints)
      expect(mockedAxios.get).toHaveBeenCalledWith(
        'https://api.github.com/users/TestUser',
        { headers: { Authorization: 'token test-token' } },
      );

      // Cached: second call should not hit axios again
      const result2 = await service.getUserFollowersAndFollowing('TestUser');
      expect(result2).toEqual({ followers: 123, following: 456 });
      expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    });
  });

  describe('searchBeginnerIssues', () => {
    it('should search open, unassigned issues with beginner labels in the org', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        status: 200,
        data: { total_count: 1, items: [{ number: 42 }] },
        headers: {},
      });

      const result = await service.searchBeginnerIssues();

      const url = new URL(mockedAxios.get.mock.calls.at(-1)[0] as string);
      expect(url.searchParams.get('q')).toBe(
        'user:c2siorg is:issue is:open archived:false no:assignee ' +
          'label:"good first issue","good-first-issue","beginner","easy"',
      );
      expect(url.searchParams.get('per_page')).toBe('100');
      expect(result).toEqual({ total_count: 1, items: [{ number: 42 }] });
    });

    it('should cache the search', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        status: 200,
        data: { total_count: 0, items: [] },
        headers: {},
      });

      await service.searchBeginnerIssues();
      await service.searchBeginnerIssues();

      expect(mockedAxios.get).toHaveBeenCalledTimes(1);
    });

    it('should return an empty list when GitHub returns no items', async () => {
      mockedAxios.get.mockResolvedValueOnce({
        status: 200,
        data: {},
        headers: {},
      });

      await expect(service.searchBeginnerIssues()).resolves.toEqual({
        total_count: 0,
        items: [],
      });
    });
  });
});

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { GithubGraphqlService } from './github.graphql.service';
import { CacheService } from '../common/cache.service';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('GithubGraphqlService', () => {
  let service: GithubGraphqlService;
  let cacheService: CacheService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GithubGraphqlService,
        CacheService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'GITHUB_ACCESS_TOKEN') return 'test-token';
              if (key === 'GITHUB_ORG_NAME') return 'c2siorg';
              return undefined;
            }),
          },
        },
      ],
    }).compile();

    service = module.get<GithubGraphqlService>(GithubGraphqlService);
    cacheService = module.get<CacheService>(CacheService);
    jest.clearAllMocks();
  });

  afterEach(() => {
    cacheService.clear();
  });

  describe('getBulkPullCounts', () => {
    it('queries pullRequests with GraphQL variables and caches counts', async () => {
      mockedAxios.post.mockResolvedValue({
        data: {
          data: {
            repo_0: { pullRequests: { totalCount: 420 } },
            repo_1: { pullRequests: { totalCount: 15 } },
          },
        },
      });

      const result = await service.getBulkPullCounts(['Webiu', 'repo-two']);

      expect(result).toEqual({
        Webiu: 420,
        'repo-two': 15,
      });

      expect(mockedAxios.post).toHaveBeenCalledTimes(1);
      const [url, body] = mockedAxios.post.mock.calls[0] as [
        string,
        { query: string; variables: Record<string, string> },
      ];
      expect(url).toBe('https://api.github.com/graphql');
      expect(body.query).toContain('pullRequests { totalCount }');
      expect(body.query).not.toContain('pulls { totalCount }');
      expect(body.query).toContain('$owner: String!');
      expect(body.query).toContain('$name_0: String!');
      expect(body.query).toContain('$name_1: String!');
      expect(body.variables).toEqual({
        owner: 'c2siorg',
        name_0: 'Webiu',
        name_1: 'repo-two',
      });

      expect(cacheService.get<number>('pull_count_c2siorg_Webiu')).toBe(420);
      expect(cacheService.get<number>('pull_count_c2siorg_repo-two')).toBe(15);
    });

    it('returns cached pull counts without calling axios.post', async () => {
      cacheService.set('pull_count_c2siorg_Webiu', 310, 600);

      const result = await service.getBulkPullCounts(['Webiu']);

      expect(result).toEqual({ Webiu: 310 });
      expect(mockedAxios.post).not.toHaveBeenCalled();
    });

    it('returns 0 without caching when GraphQL returns errors and missing data', async () => {
      mockedAxios.post.mockResolvedValue({
        data: {
          errors: [
            {
              type: 'NOT_FOUND',
              message: 'Could not resolve to a Repository',
            },
          ],
          data: null,
        },
      });

      const result = await service.getBulkPullCounts(['missing-repo']);

      expect(result).toEqual({ 'missing-repo': 0 });
      expect(
        cacheService.get<number>('pull_count_c2siorg_missing-repo'),
      ).toBeNull();
    });

    it('returns 0 without throwing when axios.post rejects', async () => {
      mockedAxios.post.mockRejectedValue(new Error('Network timeout'));

      const result = await service.getBulkPullCounts(['Webiu']);

      expect(result).toEqual({ Webiu: 0 });
      expect(cacheService.get<number>('pull_count_c2siorg_Webiu')).toBeNull();
    });
  });
});

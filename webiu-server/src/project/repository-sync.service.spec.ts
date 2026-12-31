/* eslint-disable @typescript-eslint/no-namespace */
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { RepositorySyncService } from './repository-sync.service';
import { GithubService } from '../github/github.service';
import { Repository as RepositoryEntity } from '../database/entities/repository.entity';
import { Contributor } from '../database/entities/contributor.entity';
import { RepositoryContributor } from '../database/entities/repository-contributor.entity';

describe('RepositorySyncService', () => {
  let service: RepositorySyncService;
  let repoRepositoryMock: any;
  let contributorRepositoryMock: any;
  let repoContributorRepositoryMock: any;
  let githubServiceMock: any;

  beforeEach(async () => {
    repoRepositoryMock = {
      count: jest.fn(),
      findOne: jest.fn(),
      findOneBy: jest.fn(),
      update: jest.fn(),
      create: jest.fn().mockImplementation((dto) => ({ ...dto })),
      save: jest
        .fn()
        .mockImplementation((obj) =>
          Promise.resolve({ id: 'mock-repo-uuid', ...obj }),
        ),
    };

    contributorRepositoryMock = {
      findBy: jest.fn().mockResolvedValue([]),
      findOneByOrFail: jest
        .fn()
        .mockResolvedValue({ id: 'mock-contributor-uuid' }),
      upsert: jest.fn(),
    };

    repoContributorRepositoryMock = {
      upsert: jest.fn(),
      delete: jest.fn(),
    };

    const repositories = new Map<unknown, unknown>([
      [RepositoryEntity, repoRepositoryMock],
      [Contributor, contributorRepositoryMock],
      [RepositoryContributor, repoContributorRepositoryMock],
    ]);
    const manager = {
      getRepository: (entity: unknown) => repositories.get(entity),
      transaction: jest.fn((callback) => callback(manager)),
    };
    repoRepositoryMock.manager = manager;

    githubServiceMock = {
      org: 'c2siorg',
      getAllOrgReposSorted: jest.fn(),
      getRepo: jest.fn(),
      getRepoContributorSnapshot: jest.fn().mockResolvedValue([]),
      getPublicUserProfile: jest
        .fn()
        .mockResolvedValue({ name: 'Mock User', bio: 'Mock Bio' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RepositorySyncService,
        {
          provide: getRepositoryToken(RepositoryEntity),
          useValue: repoRepositoryMock,
        },
        {
          provide: GithubService,
          useValue: githubServiceMock,
        },
      ],
    }).compile();

    service = module.get<RepositorySyncService>(RepositorySyncService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('onApplicationBootstrap', () => {
    it('should trigger syncRepositories if repository count is 0', async () => {
      repoRepositoryMock.count.mockResolvedValue(0);
      githubServiceMock.getAllOrgReposSorted.mockResolvedValue([]);

      const syncSpy = jest
        .spyOn(service, 'syncRepositories')
        .mockResolvedValue([]);

      await service.onApplicationBootstrap();

      expect(repoRepositoryMock.count).toHaveBeenCalled();
      expect(syncSpy).toHaveBeenCalled();
    });

    it('should NOT trigger syncRepositories if repository count is greater than 0', async () => {
      repoRepositoryMock.count.mockResolvedValue(5);

      const syncSpy = jest.spyOn(service, 'syncRepositories');

      await service.onApplicationBootstrap();

      expect(repoRepositoryMock.count).toHaveBeenCalled();
      expect(syncSpy).not.toHaveBeenCalled();
    });
  });

  describe('syncRepositories', () => {
    it('should fetch from Github and upsert new and existing repositories', async () => {
      const mockGithubRepos = [
        {
          id: 12345,
          name: 'repo-one',
          description: 'Desc 1',
          homepage: 'Home 1',
          topics: ['topic-1'],
          stargazers_count: 10,
          forks_count: 5,
        },
        {
          id: 67890,
          name: 'repo-two',
          description: 'Desc 2',
          homepage: 'Home 2',
          topics: ['topic-2'],
          stargazers_count: 20,
          forks_count: 10,
        },
      ];

      githubServiceMock.getAllOrgReposSorted.mockResolvedValue(mockGithubRepos);

      // First repo exists, second does not
      repoRepositoryMock.findOne
        .mockResolvedValueOnce({
          githubRepoId: '12345',
          name: 'old-name',
        } as RepositoryEntity)
        .mockResolvedValueOnce(null);

      await service.syncRepositories();

      expect(githubServiceMock.getAllOrgReposSorted).toHaveBeenCalled();
      expect(repoRepositoryMock.findOne).toHaveBeenNiftyOrUniquelyCalledWith({
        where: { githubRepoId: '12345' },
      });
      expect(repoRepositoryMock.findOne).toHaveBeenNiftyOrUniquelyCalledWith({
        where: { githubRepoId: '67890' },
      });

      expect(repoRepositoryMock.create).toHaveBeenCalledWith({
        githubRepoId: '67890',
      });
      expect(repoRepositoryMock.save).toHaveBeenCalledTimes(2);
    });

    it('reports a failed contributor refresh and still syncs the other repositories', async () => {
      githubServiceMock.getAllOrgReposSorted.mockResolvedValue([
        { id: 1, name: 'repo-one' },
        { id: 2, name: 'repo-two' },
      ]);
      repoRepositoryMock.findOne.mockImplementation(({ where }) =>
        Promise.resolve({ id: `local-${where.githubRepoId}`, ...where }),
      );
      githubServiceMock.getRepoContributorSnapshot.mockImplementation(
        async (_org: string, name: string) => {
          if (name === 'repo-one') throw new Error('GitHub HTTP 503');
          return [];
        },
      );

      await expect(service.syncRepositories()).resolves.toEqual(['repo-one']);

      expect(repoRepositoryMock.update).toHaveBeenCalledWith('local-1', {
        syncStatus: 'failed',
        syncError: 'Contributor refresh failed: GitHub HTTP 503',
      });
      expect(repoContributorRepositoryMock.delete.mock.calls).toEqual([
        [{ repositoryId: 'local-2' }],
      ]);
    });

    it('continues when the failed status cannot be stored', async () => {
      githubServiceMock.getAllOrgReposSorted.mockResolvedValue([
        { id: 1, name: 'repo-one' },
        { id: 2, name: 'repo-two' },
      ]);
      githubServiceMock.getRepoContributorSnapshot.mockRejectedValue(
        new Error('GitHub HTTP 503'),
      );
      repoRepositoryMock.update.mockRejectedValue(new Error('DB unavailable'));

      await expect(service.syncRepositories()).resolves.toEqual([
        'repo-one',
        'repo-two',
      ]);
    });
  });

  describe('syncContributorsForRepository', () => {
    it('preserves stored relationships when the contributor snapshot fails', async () => {
      githubServiceMock.getRepoContributorSnapshot.mockRejectedValueOnce(
        new Error('GitHub HTTP 503'),
      );

      await service.syncContributorsForRepository({
        id: 'mock-repo-uuid',
        name: 'repo-one',
      } as RepositoryEntity);

      expect(repoContributorRepositoryMock.delete).not.toHaveBeenCalled();
      expect(repoRepositoryMock.update).toHaveBeenCalledWith(
        'mock-repo-uuid',
        expect.objectContaining({
          lastContributorRefreshAttemptAt: expect.any(Function),
        }),
      );
    });

    it('clears links for a confirmed empty snapshot', async () => {
      await service.syncContributorsForRepository({
        id: 'mock-repo-uuid',
        name: 'repo-one',
      } as RepositoryEntity);

      expect(repoContributorRepositoryMock.delete).toHaveBeenCalledWith({
        repositoryId: 'mock-repo-uuid',
      });
    });

    it('updates a full contributor page without removing links outside it', async () => {
      const snapshot = Array.from({ length: 100 }, (_, index) => ({
        id: index + 1,
        login: `contributor-${index + 1}`,
        avatar_url: 'https://example.com/avatar',
        contributions: 10,
      }));
      githubServiceMock.getRepoContributorSnapshot.mockResolvedValue(snapshot);
      contributorRepositoryMock.findBy.mockResolvedValue(
        snapshot.map(({ id }) => ({ githubUserId: String(id) })),
      );
      contributorRepositoryMock.findOneByOrFail.mockImplementation(
        async ({ githubUserId }) => ({ id: `local-${githubUserId}` }),
      );

      await service.syncContributorsForRepository({
        id: 'mock-repo-uuid',
        name: 'repo-one',
      } as RepositoryEntity);

      const [[relationships]] = repoContributorRepositoryMock.upsert.mock.calls;
      expect(relationships).toHaveLength(100);
      expect(relationships).toContainEqual({
        repositoryId: 'mock-repo-uuid',
        contributorId: 'local-100',
        contributionCount: 10,
      });
      expect(repoContributorRepositoryMock.delete).not.toHaveBeenCalled();
    });

    it('should fetch contributors, upsert them, and save relationships', async () => {
      const mockRepo = {
        id: 'mock-repo-uuid',
        name: 'repo-one',
      } as RepositoryEntity;
      const mockGitContributors = [
        {
          id: 999,
          login: 'contributor-1',
          avatar_url: 'url-1',
          html_url: 'profile-1',
          contributions: 15,
        },
      ];

      githubServiceMock.getRepoContributorSnapshot.mockResolvedValue(
        mockGitContributors,
      );

      await service.syncContributorsForRepository(mockRepo);

      expect(githubServiceMock.getRepoContributorSnapshot).toHaveBeenCalledWith(
        'c2siorg',
        'repo-one',
      );
      expect(githubServiceMock.getPublicUserProfile).toHaveBeenCalledWith(
        'contributor-1',
      );
      expect(contributorRepositoryMock.upsert).toHaveBeenCalledWith(
        {
          githubUserId: '999',
          username: 'contributor-1',
          avatarUrl: 'url-1',
          profileUrl: 'profile-1',
          displayName: 'Mock User',
          bio: 'Mock Bio',
        },
        ['githubUserId'],
      );
      expect(repoContributorRepositoryMock.upsert).toHaveBeenCalledWith(
        [
          {
            repositoryId: 'mock-repo-uuid',
            contributorId: 'mock-contributor-uuid',
            contributionCount: 15,
          },
        ],
        ['repositoryId', 'contributorId'],
      );
      expect(repoContributorRepositoryMock.delete).toHaveBeenCalled();
    });

    it('should update existing contributor profile without calling getPublicUserProfile', async () => {
      const mockRepo = {
        id: 'mock-repo-uuid',
        name: 'repo-one',
      } as RepositoryEntity;
      const mockGitContributors = [
        {
          id: 999,
          login: 'contributor-1',
          avatar_url: 'url-1-new',
          html_url: 'profile-1',
          contributions: 20,
        },
      ];

      githubServiceMock.getRepoContributorSnapshot.mockResolvedValue(
        mockGitContributors,
      );
      contributorRepositoryMock.findBy.mockResolvedValue([
        { githubUserId: '999' },
      ]);

      await service.syncContributorsForRepository(mockRepo);

      expect(githubServiceMock.getPublicUserProfile).not.toHaveBeenCalled();
      expect(contributorRepositoryMock.upsert).toHaveBeenCalledWith(
        {
          githubUserId: '999',
          username: 'contributor-1',
          avatarUrl: 'url-1-new',
          profileUrl: 'profile-1',
        },
        ['githubUserId'],
      );
      expect(repoContributorRepositoryMock.upsert).toHaveBeenCalled();
    });
  });

  it('skips a contributor refresh after another sync has attempted it', async () => {
    const candidate = {
      id: 'mock-repo-uuid',
      name: 'repo-one',
      lastContributorRefreshAttemptAt: null,
    } as RepositoryEntity;
    repoRepositoryMock.findOneBy.mockResolvedValue({
      ...candidate,
      lastContributorRefreshAttemptAt: new Date('2026-12-13T00:00:00Z'),
    });

    await service.refreshRepositoryContributors(candidate);

    expect(githubServiceMock.getRepoContributorSnapshot).not.toHaveBeenCalled();
    expect(repoRepositoryMock.update).not.toHaveBeenCalled();
  });

  it.each([
    ['Contributor refresh failed: GitHub HTTP 503', true],
    ['Could not confirm GitHub repository 1 owns repo-one', false],
    [null, false],
  ])(
    'after a successful refresh, stored error %p is cleared: %p',
    async (syncError, cleared) => {
      const candidate = {
        id: 'mock-repo-uuid',
        name: 'repo-one',
        syncError,
      } as RepositoryEntity;
      repoRepositoryMock.findOneBy.mockResolvedValue(candidate);

      await service.refreshRepositoryContributors(candidate);

      const success = [
        'mock-repo-uuid',
        { syncStatus: 'success', syncError: null },
      ];
      if (cleared) {
        expect(repoRepositoryMock.update).toHaveBeenCalledWith(...success);
      } else {
        expect(repoRepositoryMock.update).not.toHaveBeenCalledWith(...success);
      }
    },
  );

  describe('syncSingleRepository', () => {
    it('should bypass cache when fetching repo metadata and persist updated visibility', async () => {
      githubServiceMock.getRepo.mockResolvedValueOnce({
        id: 12345,
        name: 'repo-one',
        description: 'Desc',
        homepage: null,
        topics: [],
        stargazers_count: 10,
        forks_count: 2,
        private: true,
        archived: false,
        language: 'TypeScript',
      });
      repoRepositoryMock.findOne.mockResolvedValueOnce({
        id: 'mock-repo-uuid',
        githubRepoId: '12345',
        name: 'repo-one',
        visibility: 'public',
      });

      await service.syncSingleRepository('repo-one', '12345');

      expect(githubServiceMock.getRepo).toHaveBeenCalledWith('repo-one', true);
      expect(repoRepositoryMock.save).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'repo-one',
          visibility: 'private',
          reconciliationSource: 'webhook',
        }),
      );
    });

    it('should deactivate repository when getRepo returns null', async () => {
      githubServiceMock.getRepo.mockResolvedValueOnce(null);
      await service.syncSingleRepository('repo-one', '12345');

      expect(repoRepositoryMock.update).toHaveBeenCalledWith(
        { githubRepoId: '12345', name: 'repo-one' },
        expect.objectContaining({ isActive: false }),
      );
    });
  });

  it('does not sync a replacement in response to a webhook for the old ID', async () => {
    githubServiceMock.getRepo.mockResolvedValueOnce({
      id: 12346,
      name: 'repo-one',
    });

    await service.syncSingleRepository('repo-one', '12345');

    expect(repoRepositoryMock.save).not.toHaveBeenCalled();
    expect(repoRepositoryMock.update).not.toHaveBeenCalled();
  });

  it('deactivates the GitHub ID from the deletion event', async () => {
    await service.deleteRepository('repo-one', '12345');

    expect(repoRepositoryMock.update).toHaveBeenCalledWith(
      { githubRepoId: '12345' },
      expect.objectContaining({ isActive: false }),
    );
  });
});

// Custom matcher helper to handle calls safely
const customMatcher = {
  toHaveBeenNiftyOrUniquelyCalledWith(received: any, expected: any) {
    const pass = received.mock.calls.some(
      (call: any) => JSON.stringify(call[0]) === JSON.stringify(expected),
    );
    return {
      pass,
      message: () =>
        `expected ${received.mockName} to have been called with ${JSON.stringify(expected)}`,
    };
  },
};
expect.extend(customMatcher);

declare global {
  namespace jest {
    interface Matchers<R> {
      toHaveBeenNiftyOrUniquelyCalledWith(expected: any): R;
    }
  }
}

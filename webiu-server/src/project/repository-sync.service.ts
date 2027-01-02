import { Injectable, OnApplicationBootstrap, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository, In, Not } from 'typeorm';
import {
  GithubRepo,
  GithubService,
  REPO_CONTRIBUTOR_PAGE_SIZE,
} from '../github/github.service';
import { Repository as RepositoryEntity } from '../database/entities/repository.entity';
import { Contributor } from '../database/entities/contributor.entity';
import { RepositoryContributor } from '../database/entities/repository-contributor.entity';

const CONTRIBUTOR_REFRESH_ERROR = 'Contributor refresh failed';

@Injectable()
export class RepositorySyncService implements OnApplicationBootstrap {
  private readonly logger = new Logger(RepositorySyncService.name);

  constructor(
    @InjectRepository(RepositoryEntity)
    private readonly repoRepository: Repository<RepositoryEntity>,
    private readonly githubService: GithubService,
  ) {}

  private async runLocked<T>(
    repoName: string,
    fn: (repository: Repository<RepositoryEntity>) => Promise<T>,
  ): Promise<T> {
    const lockId = this.getLockId(repoName.toLowerCase());
    if (
      !this.repoRepository.manager ||
      !this.repoRepository.manager.connection
    ) {
      return await fn(this.repoRepository);
    }
    const queryRunner =
      this.repoRepository.manager.connection.createQueryRunner();
    await queryRunner.connect();

    try {
      this.logger.log(
        `Acquiring database advisory lock for repository: ${repoName} (ID: ${lockId})`,
      );
      await queryRunner.query('SELECT pg_advisory_lock($1)', [lockId]);
      this.logger.log(`Advisory lock acquired for repository: ${repoName}`);

      return await fn(queryRunner.manager.getRepository(RepositoryEntity));
    } finally {
      try {
        await queryRunner.query('SELECT pg_advisory_unlock($1)', [lockId]);
        this.logger.log(`Advisory lock released for repository: ${repoName}`);
      } catch (err) {
        this.logger.error(
          `Failed to release advisory lock for repository ${repoName}:`,
          err.message,
        );
      } finally {
        await queryRunner.release();
      }
    }
  }

  private getLockId(str: string): number {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = (hash << 5) - hash + str.charCodeAt(i);
      hash |= 0; // Convert to 32bit integer
    }
    return Math.abs(hash);
  }

  async onApplicationBootstrap() {
    this.logger.log(
      'Checking if initial repository synchronization is required...',
    );
    const count = await this.repoRepository.count();

    if (count === 0) {
      this.logger.log(
        'No repositories found in database. Running initial sync in the background...',
      );
      this.syncRepositories('bootstrap')
        .then(() => {
          this.logger.log('Initial repository synchronization finished.');
        })
        .catch((error) => {
          this.logger.error(
            'Failed to run initial repository sync:',
            error.message,
          );
        });
    } else {
      this.logger.log('Repositories already exist in database.');
    }
  }

  private async saveRepositoryDataInternal(
    repository: Repository<RepositoryEntity>,
    repo: RepositoryEntity,
    gitRepo: GithubRepo,
    source: string,
  ): Promise<RepositoryEntity> {
    const nameOwner = await repository.findOneBy({
      name: gitRepo.name,
      isActive: true,
    });
    const previousOwner =
      nameOwner && nameOwner.githubRepoId !== repo.githubRepoId
        ? nameOwner
        : null;

    if (previousOwner) {
      const current = await this.githubService.getRepo(gitRepo.name, true);
      if (
        !current ||
        String(current.id) !== repo.githubRepoId ||
        current.name !== gitRepo.name
      ) {
        throw new Error(
          `Could not confirm GitHub repository ${repo.githubRepoId} owns ${gitRepo.name}`,
        );
      }
      gitRepo = current;
    }
    repo.name = gitRepo.name;
    repo.description = gitRepo.description;
    repo.homepage = gitRepo.homepage;
    repo.topics = gitRepo.topics || [];
    repo.stars = gitRepo.stargazers_count;
    repo.forks = gitRepo.forks_count;
    repo.visibility = gitRepo.private ? 'private' : 'public';
    repo.isArchived = gitRepo.archived || false;
    repo.language = gitRepo.language || null;
    repo.lastSyncedAt = new Date();
    repo.isActive = !gitRepo.archived;
    repo.syncStatus = 'success';
    repo.syncError = null;
    repo.reconciliationSource = source;

    if (source === 'webhook') {
      repo.lastWebhookAt = new Date();
    } else if (source === 'cron') {
      repo.lastReconciliationAt = new Date();
    }

    const metadata = { ...repo, lastContributorRefreshAttemptAt: undefined };
    const savedRepo = previousOwner
      ? await repository.manager.transaction(async (manager) => {
          const repositories = manager.getRepository(RepositoryEntity);
          await repositories.update(
            {
              githubRepoId: previousOwner.githubRepoId,
              name: previousOwner.name,
              isActive: true,
            },
            this.inactiveRepositoryFields(source),
          );
          return repositories.save(metadata);
        })
      : await repository.save(metadata);
    if (savedRepo.isActive) {
      await this.syncContributorsForRepository(savedRepo, repository.manager);
    }
    return savedRepo;
  }

  async saveRepositoryData(
    repo: RepositoryEntity,
    gitRepo: any,
    source: string,
  ): Promise<RepositoryEntity> {
    return this.runLocked(gitRepo.name, async (repository) => {
      const current = await repository.findOne({
        where: { githubRepoId: repo.githubRepoId },
      });
      return this.saveRepositoryDataInternal(
        repository,
        current ?? repo,
        gitRepo,
        source,
      );
    });
  }

  async refreshRepositoryContributors(
    candidate: RepositoryEntity,
  ): Promise<void> {
    await this.runLocked(candidate.name, async (repository) => {
      const repo = await repository.findOneBy({
        id: candidate.id,
        name: candidate.name,
        isActive: true,
        isArchived: false,
      });
      if (
        !repo ||
        repo.lastContributorRefreshAttemptAt?.getTime() !==
          candidate.lastContributorRefreshAttemptAt?.getTime()
      ) {
        return;
      }

      await this.syncContributorsForRepository(repo, repository.manager);
    });
  }

  async syncContributorsForRepository(
    repo: RepositoryEntity,
    manager: EntityManager = this.repoRepository.manager,
  ): Promise<void> {
    this.logger.log(`Syncing contributors for repository ${repo.name}...`);
    try {
      await manager.getRepository(RepositoryEntity).update(repo.id, {
        // Give overlapping runs a new marker even within the same millisecond.
        lastContributorRefreshAttemptAt: () =>
          'GREATEST(LOCALTIMESTAMP, "lastContributorRefreshAttemptAt" + INTERVAL \'1 millisecond\')',
        updatedAt: () => '"updatedAt"',
      });
      const gitContributors =
        await this.githubService.getRepoContributorSnapshot(
          this.githubService.org,
          repo.name,
        );

      const contributors = gitContributors
        .map((entry) => ({
          profile: {
            githubUserId: String(entry.id),
            username: entry.login,
            avatarUrl: entry.avatar_url,
            profileUrl: entry.html_url || `https://github.com/${entry.login}`,
          },
          contributionCount: entry.contributions,
        }))
        .sort((left, right) =>
          left.profile.githubUserId.localeCompare(right.profile.githubUserId),
        );
      const githubUserIds = contributors.map(
        ({ profile }) => profile.githubUserId,
      );
      const knownContributors = await manager
        .getRepository(Contributor)
        .findBy({
          githubUserId: In(githubUserIds),
        });
      const knownGithubIds = new Set(
        knownContributors.map(({ githubUserId }) => githubUserId),
      );

      for (const { profile } of contributors) {
        if (!knownGithubIds.has(profile.githubUserId)) {
          try {
            const details = await this.githubService.getPublicUserProfile(
              profile.username,
            );
            Object.assign(profile, {
              displayName: details.name || null,
              bio: details.bio || null,
            });
          } catch (err) {
            this.logger.warn(
              `Failed to fetch public profile for new contributor ${profile.username}: ${err.message}`,
            );
          }
        }
      }

      await manager.transaction(async (transaction) => {
        if (repo.syncError?.startsWith(CONTRIBUTOR_REFRESH_ERROR)) {
          await transaction
            .getRepository(RepositoryEntity)
            .update(repo.id, { syncStatus: 'success', syncError: null });
        }

        const contributorRepository = transaction.getRepository(Contributor);
        const links = transaction.getRepository(RepositoryContributor);
        const relationships: Pick<
          RepositoryContributor,
          'repositoryId' | 'contributorId' | 'contributionCount'
        >[] = [];

        // Update contributor rows in a consistent order across repositories.
        for (const { profile, contributionCount } of contributors) {
          await contributorRepository.upsert(profile, ['githubUserId']);
          const savedContributor = await contributorRepository.findOneByOrFail({
            githubUserId: profile.githubUserId,
          });
          relationships.push({
            repositoryId: repo.id,
            contributorId: savedContributor.id,
            contributionCount,
          });
        }

        if (relationships.length === 0) {
          await links.delete({ repositoryId: repo.id });
          return;
        }

        await links.upsert(relationships, ['repositoryId', 'contributorId']);
        // A full page may omit valid contributors on later pages.
        if (gitContributors.length < REPO_CONTRIBUTOR_PAGE_SIZE) {
          await links.delete({
            repositoryId: repo.id,
            contributorId: Not(
              In(relationships.map(({ contributorId }) => contributorId)),
            ),
          });
        }
      });
      this.logger.log(
        `Successfully synced ${contributors.length} contributors for repo ${repo.name}.`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to sync contributors for repository ${repo.name}:`,
        error.message,
      );
      repo.syncStatus = 'failed';
      repo.syncError = `${CONTRIBUTOR_REFRESH_ERROR}: ${error.message}`;
      try {
        await manager.getRepository(RepositoryEntity).update(repo.id, {
          syncStatus: repo.syncStatus,
          syncError: repo.syncError,
        });
      } catch (err) {
        this.logger.error(
          `Failed to record contributor sync failure for repository ${repo.name}:`,
          err.message,
        );
      }
    }
  }

  /** Returns the names of repositories whose contributors were not refreshed. */
  async syncRepositories(source: string = 'manual'): Promise<string[]> {
    this.logger.log('Starting repository synchronization with GitHub...');
    const githubRepos = await this.githubService.getAllOrgReposSorted();
    const failedContributorRefreshes: string[] = [];

    for (const gitRepo of githubRepos) {
      const githubRepoId = String(gitRepo.id);

      const repo = this.repoRepository.create({ githubRepoId });
      const savedRepo = await this.saveRepositoryData(repo, gitRepo, source);
      if (savedRepo.syncStatus === 'failed') {
        failedContributorRefreshes.push(savedRepo.name);
      }
    }

    this.logger.log(
      `Synchronized ${githubRepos.length} repositories (${failedContributorRefreshes.length} contributor refreshes failed).`,
    );
    return failedContributorRefreshes;
  }

  async syncSingleRepository(
    repoName: string,
    githubRepoId: string,
    source: string = 'webhook',
  ): Promise<void> {
    await this.runLocked(repoName, async (repository) => {
      try {
        const gitRepo = await this.githubService.getRepo(repoName, true);
        if (!gitRepo) {
          await repository.update(
            { githubRepoId, name: repoName },
            this.inactiveRepositoryFields(source),
          );
          return;
        }
        if (String(gitRepo.id) !== githubRepoId) {
          this.logger.log(
            `Ignoring webhook for a previous owner of ${repoName}`,
          );
          return;
        }

        const current = await repository.findOne({ where: { githubRepoId } });
        const repo = current ?? repository.create({ githubRepoId });
        await this.saveRepositoryDataInternal(
          repository,
          repo,
          gitRepo,
          source,
        );
      } catch (error) {
        this.logger.error(
          `Failed to sync repository ${repoName}:`,
          error.message,
        );
        await repository.update(
          { githubRepoId, name: repoName },
          {
            syncStatus: 'failed',
            syncError: error.message,
            reconciliationSource: source,
          },
        );
        throw error;
      }
    });
  }

  async deleteRepository(
    repoName: string,
    githubRepoId: string,
    source: string = 'webhook',
  ): Promise<void> {
    await this.runLocked(repoName, async (repository) => {
      if (source === 'cron') {
        const active = await repository.findOneBy({
          githubRepoId,
          isActive: true,
        });
        if (!active) return;

        // The organization listing may predate a concurrent webhook sync.
        const current = await this.githubService.getRepo(active.name, true);
        if (current && String(current.id) === githubRepoId) return;
      }
      await repository.update(
        { githubRepoId },
        this.inactiveRepositoryFields(source),
      );
    });
  }

  private inactiveRepositoryFields(source: string): Partial<RepositoryEntity> {
    const now = new Date();
    return {
      isActive: false,
      syncStatus: 'success',
      syncError: null,
      reconciliationSource: source,
      lastSyncedAt: now,
      ...(source === 'webhook' && { lastWebhookAt: now }),
      ...(source === 'cron' && { lastReconciliationAt: now }),
    };
  }
}

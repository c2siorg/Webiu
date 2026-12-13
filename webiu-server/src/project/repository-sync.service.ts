import { Injectable, OnApplicationBootstrap, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository, In, Not } from 'typeorm';
import { GithubService } from '../github/github.service';
import { Repository as RepositoryEntity } from '../database/entities/repository.entity';
import { Contributor } from '../database/entities/contributor.entity';
import { RepositoryContributor } from '../database/entities/repository-contributor.entity';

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
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    const lockId = this.getLockId(repoName);
    if (
      !this.repoRepository.manager ||
      !this.repoRepository.manager.connection
    ) {
      return await fn(this.repoRepository.manager);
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

      return await fn(queryRunner.manager);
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
          this.logger.log(
            'Initial repository synchronization completed successfully.',
          );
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

  async saveRepositoryDataInternal(
    repo: RepositoryEntity,
    gitRepo: any,
    source: string,
    manager: EntityManager = this.repoRepository.manager,
  ): Promise<RepositoryEntity> {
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

    const savedRepo = await manager.getRepository(RepositoryEntity).save({
      ...repo,
      lastContributorRefreshAttemptAt: undefined,
    });
    await this.syncContributorsForRepository(savedRepo, manager);
    return savedRepo;
  }

  async saveRepositoryData(
    repo: RepositoryEntity,
    gitRepo: any,
    source: string,
  ): Promise<RepositoryEntity> {
    return this.runLocked(gitRepo.name, async (manager) => {
      return this.saveRepositoryDataInternal(repo, gitRepo, source, manager);
    });
  }

  async refreshRepositoryContributors(
    candidate: RepositoryEntity,
  ): Promise<void> {
    await this.runLocked(candidate.name, async (manager) => {
      const repo = await manager.getRepository(RepositoryEntity).findOneBy({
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

      await this.syncContributorsForRepository(repo, manager);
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

        if (relationships.length > 0) {
          await links.upsert(relationships, ['repositoryId', 'contributorId']);
          await links.delete({
            repositoryId: repo.id,
            contributorId: Not(
              In(relationships.map(({ contributorId }) => contributorId)),
            ),
          });
        } else {
          await links.delete({ repositoryId: repo.id });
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
    }
  }

  async syncRepositories(source: string = 'manual'): Promise<void> {
    this.logger.log('Starting repository synchronization with GitHub...');
    const githubRepos = await this.githubService.getAllOrgReposSorted();

    for (const gitRepo of githubRepos) {
      const githubRepoId = String(gitRepo.id);

      let repo = await this.repoRepository.findOne({
        where: { githubRepoId },
      });

      if (!repo) {
        repo = this.repoRepository.create({ githubRepoId });
      }

      await this.saveRepositoryData(repo, gitRepo, source);
    }

    this.logger.log(`Synchronized ${githubRepos.length} repositories.`);
  }

  async syncSingleRepository(
    repoName: string,
    source: string = 'webhook',
  ): Promise<void> {
    this.logger.log(`Starting synchronization for repository: ${repoName}`);
    try {
      const gitRepo = await this.githubService.getRepo(repoName, true);
      if (!gitRepo) {
        this.logger.warn(
          `Repository ${repoName} not found on GitHub. Deleting from local DB if exists.`,
        );
        await this.deleteRepository(repoName, source);
        return;
      }

      await this.runLocked(repoName, async (manager) => {
        const repository = manager.getRepository(RepositoryEntity);
        const githubRepoId = String(gitRepo.id);
        let repo = await repository.findOne({
          where: { githubRepoId },
        });

        if (!repo) {
          repo = repository.create({ githubRepoId });
        }

        await this.saveRepositoryDataInternal(repo, gitRepo, source, manager);
      });
      this.logger.log(`Synchronized repository ${repoName} successfully.`);
    } catch (error) {
      this.logger.error(
        `Failed to sync repository ${repoName}:`,
        error.message,
      );
      try {
        await this.runLocked(repoName, async (manager) => {
          const repository = manager.getRepository(RepositoryEntity);
          const repo = await repository.findOne({
            where: { name: repoName },
          });
          if (repo) {
            repo.syncStatus = 'failed';
            repo.syncError = error.message;
            repo.reconciliationSource = source;
            await repository.save(repo);
          }
        });
      } catch (logErr) {
        this.logger.error(
          `Failed to log sync error for ${repoName}:`,
          logErr.message,
        );
      }
      throw error;
    }
  }

  async deleteRepository(
    repoName: string,
    source: string = 'webhook',
  ): Promise<void> {
    await this.runLocked(repoName, async (manager) => {
      const repository = manager.getRepository(RepositoryEntity);
      this.logger.log(
        `Soft-deleting (marking inactive) repository: ${repoName}`,
      );
      const repo = await repository.findOne({
        where: { name: repoName },
      });
      if (repo) {
        repo.isActive = false;
        repo.syncStatus = 'success';
        repo.syncError = null;
        repo.reconciliationSource = source;
        repo.lastSyncedAt = new Date();

        if (source === 'webhook') {
          repo.lastWebhookAt = new Date();
        } else if (source === 'cron') {
          repo.lastReconciliationAt = new Date();
        }

        await repository.save(repo);
        this.logger.log(`Marked repository ${repoName} as inactive.`);
      } else {
        this.logger.log(
          `Repository ${repoName} not found in database for deactivation.`,
        );
      }
    });
  }
}

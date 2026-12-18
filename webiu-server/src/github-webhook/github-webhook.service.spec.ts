import { Test, TestingModule } from '@nestjs/testing';
import { GithubWebhookService } from './github-webhook.service';
import { RepositorySyncService } from '../project/repository-sync.service';

describe('GithubWebhookService', () => {
  let service: GithubWebhookService;
  let syncService: RepositorySyncService;

  const mockRepositorySyncService = {
    syncSingleRepository: jest.fn(),
    deleteRepository: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GithubWebhookService,
        { provide: RepositorySyncService, useValue: mockRepositorySyncService },
      ],
    }).compile();

    service = module.get<GithubWebhookService>(GithubWebhookService);
    syncService = module.get<RepositorySyncService>(RepositorySyncService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should ignore non-repository events', async () => {
    await service.handleWebhookEvent('push', { action: 'created' });
    expect(syncService.syncSingleRepository).not.toHaveBeenCalled();
    expect(syncService.deleteRepository).not.toHaveBeenCalled();
  });

  it('should trigger syncSingleRepository on created, edited, renamed, archived and unarchived actions', async () => {
    const actions = ['created', 'edited', 'renamed', 'archived', 'unarchived'];
    for (const action of actions) {
      await service.handleWebhookEvent('repository', {
        action,
        repository: { name: 'test-repo', id: 123 },
      });
      expect(syncService.syncSingleRepository).toHaveBeenCalledWith(
        'test-repo',
        '123',
      );
    }
    expect(syncService.deleteRepository).not.toHaveBeenCalled();
  });

  it('should trigger syncSingleRepository on publicized and privatized actions', async () => {
    const actions = ['publicized', 'privatized'];

    for (const action of actions) {
      await service.handleWebhookEvent('repository', {
        action,
        repository: { name: 'test-repo', id: 123 },
      });
    }

    expect(syncService.syncSingleRepository).toHaveBeenCalledTimes(2);
    expect(syncService.syncSingleRepository).toHaveBeenNthCalledWith(
      1,
      'test-repo',
      '123',
    );
    expect(syncService.syncSingleRepository).toHaveBeenNthCalledWith(
      2,
      'test-repo',
      '123',
    );
    expect(syncService.deleteRepository).not.toHaveBeenCalled();
  });

  it('forwards the deleted repository ID', async () => {
    await service.handleWebhookEvent('repository', {
      action: 'deleted',
      repository: { name: 'test-repo', id: 123 },
    });
    expect(syncService.deleteRepository).toHaveBeenCalledWith(
      'test-repo',
      '123',
    );
    expect(syncService.syncSingleRepository).not.toHaveBeenCalled();
  });

  it('ignores deletion events missing a repository ID', async () => {
    await service.handleWebhookEvent('repository', {
      action: 'deleted',
      repository: { name: 'test-repo' },
    });
    expect(syncService.deleteRepository).not.toHaveBeenCalled();
  });
});

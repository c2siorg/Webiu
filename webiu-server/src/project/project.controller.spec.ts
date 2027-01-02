import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { ProjectController, IssuesController } from './project.controller';
import { ProjectService } from './project.service';
import { RepositorySyncService } from './repository-sync.service';
import { AdminGuard } from '../auth/guards/admin.guard';
import { Admin } from '../database/entities/admin.entity';

describe('ProjectController', () => {
  let controller: ProjectController;
  let syncService: RepositorySyncService;

  const mockProjectService = {
    getAllProjects: jest.fn(),
    getIssuesAndPr: jest.fn(),
    searchProjects: jest.fn(),
    getProjectByName: jest.fn(),
    getRepoTechStack: jest.fn(),
    getProjectInsights: jest.fn(),
    getProjectReadme: jest.fn(),
    getProjectContributors: jest.fn(),
    getProjectFilters: jest.fn(),
  };

  const mockRepositorySyncService = {
    syncRepositories: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ProjectController],
      providers: [
        { provide: ProjectService, useValue: mockProjectService },
        { provide: RepositorySyncService, useValue: mockRepositorySyncService },
        {
          provide: AdminGuard,
          useValue: { canActivate: jest.fn().mockReturnValue(true) },
        },
        {
          provide: JwtService,
          useValue: { verify: jest.fn() },
        },
        {
          provide: getRepositoryToken(Admin),
          useValue: {},
        },
      ],
    }).compile();

    controller = module.get<ProjectController>(ProjectController);
    syncService = module.get<RepositorySyncService>(RepositorySyncService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('syncRepositories', () => {
    it('should call syncService.syncRepositories and return success', async () => {
      mockRepositorySyncService.syncRepositories.mockResolvedValue([]);

      const result = await controller.syncRepositories();

      expect(result).toEqual({
        success: true,
        message: 'Repositories synchronized successfully',
      });
      expect(syncService.syncRepositories).toHaveBeenCalled();
    });

    it('should report repositories whose contributors were not refreshed', async () => {
      mockRepositorySyncService.syncRepositories.mockResolvedValue([
        'repo-one',
        'repo-two',
      ]);

      await expect(controller.syncRepositories()).resolves.toEqual({
        success: false,
        message:
          'Repositories synchronized, but contributors could not be refreshed for: repo-one, repo-two',
      });
    });
  });

  describe('getAllProjects', () => {
    it('should pass parsed page/limit to service and return its value', async () => {
      const mockResult = { repositories: [{ name: 'repo1' }] };
      mockProjectService.getAllProjects.mockResolvedValue(mockResult);

      const result = await controller.getAllProjects('2', '5');

      expect(result).toEqual(mockResult);
      expect(mockProjectService.getAllProjects).toHaveBeenCalledWith(2, 5, {
        language: undefined,
        topic: undefined,
      });
    });

    it('should default page/limit when none provided', async () => {
      const mockResult = { repositories: [] };
      mockProjectService.getAllProjects.mockResolvedValue(mockResult);

      const result = await controller.getAllProjects();

      expect(result).toEqual(mockResult);
      expect(mockProjectService.getAllProjects).toHaveBeenCalledWith(1, 10, {
        language: undefined,
        topic: undefined,
      });
    });
  });

  describe('filters', () => {
    it('should pass trimmed language/topic filters to getAllProjects', async () => {
      mockProjectService.getAllProjects.mockResolvedValue({ repositories: [] });

      await controller.getAllProjects('1', '10', ' TypeScript ', 'gsoc');

      expect(mockProjectService.getAllProjects).toHaveBeenCalledWith(1, 10, {
        language: 'TypeScript',
        topic: 'gsoc',
      });
    });

    it('should drop empty filters and cap long ones at 50 characters', async () => {
      mockProjectService.getAllProjects.mockResolvedValue({ repositories: [] });

      await controller.getAllProjects('1', '10', '   ', 'x'.repeat(80));

      expect(mockProjectService.getAllProjects).toHaveBeenCalledWith(1, 10, {
        language: undefined,
        topic: 'x'.repeat(50),
      });
    });

    it('should pass filters to searchProjects', async () => {
      mockProjectService.searchProjects.mockResolvedValue({ repositories: [] });

      await controller.searchProjects('web', '1', '10', 'Python', undefined);

      expect(mockProjectService.searchProjects).toHaveBeenCalledWith(
        'web',
        1,
        10,
        { language: 'Python', topic: undefined },
      );
    });

    it('should return filter options from the service', async () => {
      const options = { languages: [], topics: [] };
      mockProjectService.getProjectFilters.mockResolvedValue(options);

      await expect(controller.getProjectFilters()).resolves.toEqual(options);
    });
  });

  describe('getProjectReadme', () => {
    it('should return the README from the service', async () => {
      mockProjectService.getProjectReadme.mockResolvedValue({ html: null });

      await expect(controller.getProjectReadme('Webiu')).resolves.toEqual({
        html: null,
      });
      expect(mockProjectService.getProjectReadme).toHaveBeenCalledWith('Webiu');
    });
  });

  describe('getRepoTechStack', () => {
    it('should return tech stack from service', async () => {
      const mockResult = { languages: ['TypeScript', 'JavaScript'] };
      mockProjectService.getRepoTechStack.mockResolvedValue(mockResult);

      const result = await controller.getRepoTechStack('Webiu');

      expect(result).toEqual(mockResult);
      expect(mockProjectService.getRepoTechStack).toHaveBeenCalledWith('Webiu');
    });
  });
});

describe('IssuesController', () => {
  let controller: IssuesController;

  const mockProjectService = {
    getAllProjects: jest.fn(),
    getIssuesAndPr: jest.fn(),
    getBeginnerIssues: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [IssuesController],
      providers: [{ provide: ProjectService, useValue: mockProjectService }],
    }).compile();

    controller = module.get<IssuesController>(IssuesController);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('getIssuesAndPr', () => {
    it('should return issues and PR counts', async () => {
      const mockResult = { issues: 5, pullRequests: 3 };
      mockProjectService.getIssuesAndPr.mockResolvedValue(mockResult);

      const result = await controller.getIssuesAndPr('c2siorg', 'repo1');

      expect(result).toEqual(mockResult);
      expect(mockProjectService.getIssuesAndPr).toHaveBeenCalledWith(
        'c2siorg',
        'repo1',
      );
    });
  });

  describe('getBeginnerIssues', () => {
    it('should return the beginner issues from the service', async () => {
      const mockResult = { total: 0, issues: [] };
      mockProjectService.getBeginnerIssues.mockResolvedValue(mockResult);

      await expect(controller.getBeginnerIssues()).resolves.toEqual(mockResult);
      expect(mockProjectService.getBeginnerIssues).toHaveBeenCalledTimes(1);
    });
  });
});

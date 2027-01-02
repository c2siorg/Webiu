import { Test, TestingModule } from '@nestjs/testing';
import { UserService } from './user.service';
import { GithubService } from '../github/github.service';
import {
  InternalServerErrorException,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { AxiosError, AxiosResponse } from 'axios';

const githubError = (status: number) =>
  new AxiosError('GitHub error', undefined, undefined, undefined, {
    status,
    data: { message: 'GitHub error' },
  } as AxiosResponse);

describe('UserService', () => {
  let service: UserService;
  let loggerErrorSpy: jest.SpyInstance;
  const mockGithubService = {
    getPublicUserProfile: jest.fn(),
    getUserFollowersAndFollowing: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserService,
        { provide: GithubService, useValue: mockGithubService },
      ],
    }).compile();

    service = module.get<UserService>(UserService);
    loggerErrorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getFollowersAndFollowing', () => {
    it('should return followers and following on success', async () => {
      mockGithubService.getUserFollowersAndFollowing.mockResolvedValue({
        followers: 100,
        following: 50,
      });
      const result = await service.getFollowersAndFollowing('testuser');
      expect(result).toEqual({ followers: 100, following: 50 });
    });

    it('should throw InternalServerErrorException and log on failure', async () => {
      const error = new Error('GitHub API error');
      mockGithubService.getUserFollowersAndFollowing.mockRejectedValue(error);

      await expect(
        service.getFollowersAndFollowing('testuser'),
      ).rejects.toThrow(InternalServerErrorException);

      expect(loggerErrorSpy).toHaveBeenCalledWith(
        'Error fetching followers and following:',
        'GitHub API error',
      );
    });

    it('should throw NotFoundException when GitHub returns 404', async () => {
      mockGithubService.getUserFollowersAndFollowing.mockRejectedValueOnce(
        githubError(404),
      );

      await expect(
        service.getFollowersAndFollowing('missing-user'),
      ).rejects.toThrow(NotFoundException);
      expect(Logger.prototype.error).not.toHaveBeenCalled();
    });

    it('should throw InternalServerErrorException when GitHub returns 502', async () => {
      mockGithubService.getUserFollowersAndFollowing.mockRejectedValueOnce(
        githubError(502),
      );

      await expect(service.getFollowersAndFollowing('octocat')).rejects.toThrow(
        InternalServerErrorException,
      );
      expect(Logger.prototype.error).toHaveBeenCalled();
    });
  });

  describe('getUserProfile', () => {
    it('should return user profile on success', async () => {
      const profile = { login: 'testuser', avatar_url: 'url' };
      mockGithubService.getPublicUserProfile.mockResolvedValue(profile);
      const result = await service.getUserProfile('testuser');
      expect(result).toEqual(profile);
    });

    it('should throw InternalServerErrorException and log on failure', async () => {
      const error = new Error('GitHub API error');
      mockGithubService.getPublicUserProfile.mockRejectedValue(error);

      await expect(service.getUserProfile('testuser')).rejects.toThrow(
        InternalServerErrorException,
      );

      expect(loggerErrorSpy).toHaveBeenCalledWith(
        'Error fetching user profile:',
        'GitHub API error',
      );
    });

    it('should throw NotFoundException when GitHub returns 404', async () => {
      mockGithubService.getPublicUserProfile.mockRejectedValueOnce(
        githubError(404),
      );

      await expect(service.getUserProfile('missing-user')).rejects.toThrow(
        NotFoundException,
      );
      expect(Logger.prototype.error).not.toHaveBeenCalled();
    });

    it('should throw InternalServerErrorException when GitHub returns 502', async () => {
      mockGithubService.getPublicUserProfile.mockRejectedValueOnce(
        githubError(502),
      );

      await expect(service.getUserProfile('octocat')).rejects.toThrow(
        InternalServerErrorException,
      );
      expect(Logger.prototype.error).toHaveBeenCalled();
    });
  });
});

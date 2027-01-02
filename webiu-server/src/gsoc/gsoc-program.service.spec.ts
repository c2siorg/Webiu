import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { GsocProgramService } from './gsoc-program.service';
import { GsocProgram } from '../database/entities/gsoc-program.entity';
import { SystemSettingService } from '../system-setting/system-setting.service';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AuditLogService } from '../audit-log/audit-log.service';

describe('GsocProgramService', () => {
  let service: GsocProgramService;
  let programRepository: jest.Mocked<Repository<GsocProgram>>;
  let systemSettingService: jest.Mocked<SystemSettingService>;

  const writeRepository = {
    create: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    save: jest.fn(),
  };
  const transactionManager = {
    getRepository: jest.fn(),
    query: jest.fn(),
  };

  const mockProgramRepository = {
    manager: { transaction: jest.fn() },
    findOne: jest.fn(),
  };

  const mockSystemSettingService = {
    getSettingNumber: jest.fn(),
  };

  const mockAuditLogService = {
    createLog: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    transactionManager.getRepository.mockReturnValue(writeRepository);
    mockProgramRepository.manager.transaction.mockImplementation(
      (_isolation, write) => write(transactionManager),
    );
    mockAuditLogService.createLog.mockResolvedValue({});

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GsocProgramService,
        {
          provide: getRepositoryToken(GsocProgram),
          useValue: mockProgramRepository,
        },
        {
          provide: SystemSettingService,
          useValue: mockSystemSettingService,
        },
        {
          provide: AuditLogService,
          useValue: mockAuditLogService,
        },
      ],
    }).compile();

    service = module.get<GsocProgramService>(GsocProgramService);
    programRepository = module.get(getRepositoryToken(GsocProgram));
    systemSettingService = module.get(SystemSettingService);
  });

  describe('create', () => {
    it('should throw BadRequestException if program for the year already exists', async () => {
      writeRepository.findOne.mockResolvedValueOnce({
        id: '1',
        year: 2026,
      } as any);
      await expect(
        service.create({ year: 2026, title: 'Title' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should create an inactive program without deactivating other programs', async () => {
      writeRepository.findOne.mockResolvedValueOnce(null);
      writeRepository.create.mockReturnValueOnce({
        year: 2026,
        title: 'Title',
      } as any);
      writeRepository.save.mockResolvedValueOnce({
        id: '1',
        year: 2026,
        title: 'Title',
      } as any);

      const result = await service.create({ year: 2026, title: 'Title' });
      expect(result.year).toBe(2026);
      expect(writeRepository.save).toHaveBeenCalled();
      expect(writeRepository.update).not.toHaveBeenCalled();
    });

    it('should deactivate previous programs before saving a new active program', async () => {
      const dto = { year: 2027, title: 'New program', isActive: true };
      const saved = { id: 'new-program', ...dto };
      writeRepository.findOne.mockResolvedValueOnce(null);
      writeRepository.create.mockReturnValueOnce(dto);
      writeRepository.save.mockResolvedValueOnce(saved);

      await expect(service.create(dto)).resolves.toEqual(saved);

      expect(transactionManager.query).toHaveBeenCalledWith(
        'LOCK TABLE "gsoc_programs" IN SHARE ROW EXCLUSIVE MODE',
      );
      expect(transactionManager.query.mock.invocationCallOrder[0]).toBeLessThan(
        writeRepository.findOne.mock.invocationCallOrder[0],
      );
      expect(writeRepository.update).toHaveBeenCalledWith(
        { isActive: true },
        { isActive: false },
      );
      expect(writeRepository.update.mock.invocationCallOrder[0]).toBeLessThan(
        writeRepository.save.mock.invocationCallOrder[0],
      );
      expect(writeRepository.save).toHaveBeenCalledWith(dto);
    });
  });

  describe('update', () => {
    const program = {
      id: 'program-2027',
      year: 2027,
      title: 'GSoC 2027',
      isActive: false,
    };

    it('should deactivate previous programs before activating an existing program', async () => {
      const saved = { ...program, isActive: true };
      writeRepository.findOne.mockResolvedValueOnce({ ...program });
      writeRepository.save.mockResolvedValueOnce(saved);

      await expect(
        service.update(program.id, { isActive: true }),
      ).resolves.toEqual(saved);

      expect(writeRepository.update).toHaveBeenCalledWith(
        { isActive: true },
        { isActive: false },
      );
      expect(writeRepository.update.mock.invocationCallOrder[0]).toBeLessThan(
        writeRepository.save.mock.invocationCallOrder[0],
      );
      expect(writeRepository.save).toHaveBeenCalledWith(saved);
    });

    it('should preserve the active flag on a title-only edit', async () => {
      const active = { ...program, isActive: true };
      const saved = { ...active, title: 'Updated title' };
      writeRepository.findOne.mockResolvedValueOnce(active);
      writeRepository.save.mockResolvedValueOnce(saved);

      await expect(
        service.update(program.id, { title: saved.title }),
      ).resolves.toEqual(saved);

      expect(writeRepository.update).not.toHaveBeenCalled();
      expect(writeRepository.save).toHaveBeenCalledWith(saved);
    });

    it('should propagate a failed activation save without logging success', async () => {
      const error = new Error('Program save failed');
      writeRepository.findOne.mockResolvedValueOnce({ ...program });
      writeRepository.save.mockRejectedValueOnce(error);

      await expect(
        service.update(program.id, { isActive: true }, 'admin'),
      ).rejects.toBe(error);

      expect(mockAuditLogService.createLog).not.toHaveBeenCalled();
    });
  });

  describe('findCurrentPublicProgram', () => {
    it('should throw NotFoundException if no published program matches system setting year', async () => {
      systemSettingService.getSettingNumber.mockResolvedValueOnce(2026);
      programRepository.findOne.mockResolvedValueOnce(null);

      await expect(service.findCurrentPublicProgram()).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should return the program if found', async () => {
      systemSettingService.getSettingNumber.mockResolvedValueOnce(2026);
      const mockProgram = { id: '1', year: 2026, status: 'PUBLISHED' };
      programRepository.findOne.mockResolvedValueOnce(mockProgram as any);

      const result = await service.findCurrentPublicProgram();
      expect(result).toEqual(mockProgram);
    });
  });
});

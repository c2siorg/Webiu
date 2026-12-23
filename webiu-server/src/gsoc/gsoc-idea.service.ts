import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, QueryFailedError } from 'typeorm';
import {
  GsocIdea,
  GSOC_IDEA_NUMBER_CONSTRAINT,
} from '../database/entities/gsoc-idea.entity';
import { GsocProgram } from '../database/entities/gsoc-program.entity';
import { GsocMentor } from '../database/entities/gsoc-mentor.entity';
import { CreateIdeaDto } from './dto/create-idea.dto';
import { UpdateIdeaDto } from './dto/update-idea.dto';
import { SystemSettingService } from '../system-setting/system-setting.service';
import { AuditLogService } from '../audit-log/audit-log.service';

@Injectable()
export class GsocIdeaService {
  constructor(
    @InjectRepository(GsocIdea)
    private readonly ideaRepository: Repository<GsocIdea>,
    @InjectRepository(GsocProgram)
    private readonly programRepository: Repository<GsocProgram>,
    @InjectRepository(GsocMentor)
    private readonly mentorRepository: Repository<GsocMentor>,
    private readonly systemSettingService: SystemSettingService,
    private readonly auditLogService: AuditLogService,
  ) {}

  async create(
    createIdeaDto: CreateIdeaDto,
    adminId?: string,
  ): Promise<GsocIdea> {
    const program = await this.programRepository.findOne({
      where: { id: createIdeaDto.programId },
    });
    if (!program) {
      throw new BadRequestException(
        `GSoC Program with ID "${createIdeaDto.programId}" does not exist.`,
      );
    }

    let mentors: GsocMentor[] = [];
    if (createIdeaDto.mentorIds && createIdeaDto.mentorIds.length > 0) {
      mentors = await this.mentorRepository.find({
        where: { id: In(createIdeaDto.mentorIds) },
      });
      if (mentors.length !== createIdeaDto.mentorIds.length) {
        throw new BadRequestException('One or more mentor IDs are invalid.');
      }
    }

    // Assign displayOrder automatically if not provided
    let displayOrder = createIdeaDto.displayOrder;
    if (displayOrder === undefined) {
      const maxIdea = await this.ideaRepository.findOne({
        where: { programId: createIdeaDto.programId },
        order: { displayOrder: 'DESC' },
      });
      displayOrder = maxIdea ? maxIdea.displayOrder + 1 : 0;
    }

    const idea = this.ideaRepository.create({
      ...createIdeaDto,
      displayOrder,
      mentors,
    });

    const saved = await this.saveIdea(idea);

    if (adminId) {
      await this.auditLogService.createLog({
        adminId,
        action: 'IDEA_CREATED',
        entityType: 'gsoc_idea',
        entityId: saved.id,
        newValue: JSON.stringify(saved),
      });
    }

    return saved;
  }

  async findAll(programId?: string): Promise<GsocIdea[]> {
    const queryBuilder = this.ideaRepository
      .createQueryBuilder('idea')
      .leftJoinAndSelect('idea.mentors', 'mentor');

    if (programId) {
      queryBuilder.where('idea.programId = :programId', { programId });
    }

    return queryBuilder
      .orderBy('idea.displayOrder', 'ASC')
      .addOrderBy('idea.projectNumber', 'ASC')
      .getMany();
  }

  async findOne(id: string): Promise<GsocIdea> {
    const idea = await this.ideaRepository.findOne({
      where: { id },
      relations: ['mentors'],
    });
    if (!idea) {
      throw new NotFoundException(`Project idea with ID "${id}" not found.`);
    }
    return idea;
  }

  async update(
    id: string,
    updateIdeaDto: UpdateIdeaDto,
    adminId?: string,
  ): Promise<GsocIdea> {
    const idea = await this.findOne(id);
    const oldState = { ...idea };

    if (updateIdeaDto.programId && updateIdeaDto.programId !== idea.programId) {
      const program = await this.programRepository.findOne({
        where: { id: updateIdeaDto.programId },
      });
      if (!program) {
        throw new BadRequestException(
          `GSoC Program with ID "${updateIdeaDto.programId}" does not exist.`,
        );
      }
    }

    if (updateIdeaDto.mentorIds) {
      const mentors = await this.mentorRepository.find({
        where: { id: In(updateIdeaDto.mentorIds) },
      });
      if (mentors.length !== updateIdeaDto.mentorIds.length) {
        throw new BadRequestException('One or more mentor IDs are invalid.');
      }
      idea.mentors = mentors;
    }

    // Exclude mentorIds since we handled relation manually
    const scalarFields = { ...updateIdeaDto };
    delete scalarFields.mentorIds;
    Object.assign(idea, scalarFields);

    const saved = await this.saveIdea(idea);

    if (adminId) {
      const action =
        updateIdeaDto.status === 'PUBLISHED' && oldState.status !== 'PUBLISHED'
          ? 'IDEA_PUBLISHED'
          : 'IDEA_UPDATED';

      await this.auditLogService.createLog({
        adminId,
        action,
        entityType: 'gsoc_idea',
        entityId: saved.id,
        oldValue: JSON.stringify(oldState),
        newValue: JSON.stringify(saved),
      });
    }

    return saved;
  }

  private async saveIdea(idea: GsocIdea): Promise<GsocIdea> {
    try {
      return await this.ideaRepository.save(idea);
    } catch (error) {
      if (error instanceof QueryFailedError) {
        const { code, constraint } = error.driverError as {
          code?: string;
          constraint?: string;
        };
        if (code === '23505' && constraint === GSOC_IDEA_NUMBER_CONSTRAINT) {
          throw new ConflictException(
            `Project number ${idea.projectNumber} is already in use in this program. Choose another number.`,
          );
        }
      }
      throw error;
    }
  }

  async remove(id: string, adminId?: string): Promise<void> {
    const idea = await this.findOne(id);
    await this.ideaRepository.remove(idea);

    if (adminId) {
      await this.auditLogService.createLog({
        adminId,
        action: 'IDEA_DELETED',
        entityType: 'gsoc_idea',
        entityId: id,
        oldValue: JSON.stringify(idea),
        newValue: null,
      });
    }
  }

  async reorder(orderedIds: string[]): Promise<void> {
    for (let i = 0; i < orderedIds.length; i++) {
      await this.ideaRepository.update(orderedIds[i], { displayOrder: i });
    }
  }

  async findCurrentPublicIdeas(): Promise<GsocIdea[]> {
    const currentYear =
      await this.systemSettingService.getSettingNumber('gsoc.current_year');

    return this.ideaRepository.find({
      relations: ['mentors', 'program'],
      where: {
        status: 'PUBLISHED',
        program: {
          year: currentYear,
          status: 'PUBLISHED',
        },
      },
      order: {
        displayOrder: 'ASC',
        projectNumber: 'ASC',
      },
    });
  }
}

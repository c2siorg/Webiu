import { MigrationInterface, QueryRunner } from 'typeorm';

export class UniqueGsocIdeaNumbers1781837000000 implements MigrationInterface {
  name = 'UniqueGsocIdeaNumbers1781837000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('LOCK TABLE "gsoc_ideas" IN ACCESS EXCLUSIVE MODE');
    await queryRunner.query(`
      WITH ranked_ideas AS (
        SELECT id, "programId", "projectNumber", "createdAt",
          MAX("projectNumber") OVER (PARTITION BY "programId") AS last_number,
          ROW_NUMBER() OVER (
            PARTITION BY "programId", "projectNumber"
            ORDER BY "createdAt", id
          ) AS number_rank
        FROM "gsoc_ideas"
      ),
      duplicate_ideas AS (
        SELECT id, last_number + ROW_NUMBER() OVER (
          PARTITION BY "programId"
          ORDER BY "projectNumber", "createdAt", id
        ) AS new_number
        FROM ranked_ideas
        WHERE number_rank > 1
      )
      UPDATE "gsoc_ideas" AS idea
      SET "projectNumber" = duplicate_ideas.new_number
      FROM duplicate_ideas
      WHERE idea.id = duplicate_ideas.id
    `);
    await queryRunner.query(
      'ALTER TABLE "gsoc_ideas" ADD CONSTRAINT "UQ_gsoc_ideas_program_project_number" UNIQUE ("programId", "projectNumber")',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "gsoc_ideas" DROP CONSTRAINT "UQ_gsoc_ideas_program_project_number"',
    );
  }
}

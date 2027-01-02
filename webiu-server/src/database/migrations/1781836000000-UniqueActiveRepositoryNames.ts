import { MigrationInterface, QueryRunner } from 'typeorm';

export class UniqueActiveRepositoryNames1781836000000 implements MigrationInterface {
  name = 'UniqueActiveRepositoryNames1781836000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE UNIQUE INDEX "IDX_repositories_active_name" ON "repositories" ("name") WHERE "isActive" = true',
    );
    await queryRunner.query(
      'ALTER TABLE "repositories" DROP CONSTRAINT "UQ_98b624f19034b52b7d4a646b0c3"',
    );
    await queryRunner.query('DROP INDEX "IDX_98b624f19034b52b7d4a646b0c"');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "repositories" ADD CONSTRAINT "UQ_98b624f19034b52b7d4a646b0c3" UNIQUE ("name")',
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX "IDX_98b624f19034b52b7d4a646b0c" ON "repositories" ("name")',
    );
    await queryRunner.query('DROP INDEX "IDX_repositories_active_name"');
  }
}

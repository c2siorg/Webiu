import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddRepositoryContributorRefreshAttempt1781835000000 implements MigrationInterface {
  name = 'AddRepositoryContributorRefreshAttempt1781835000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "repositories" ADD "lastContributorRefreshAttemptAt" TIMESTAMP',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "repositories" DROP COLUMN "lastContributorRefreshAttemptAt"',
    );
  }
}

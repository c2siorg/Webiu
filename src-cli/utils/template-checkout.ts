import execa from 'execa';
import { WEBIU_BRANCH, WEBIU_REPO } from '../constants';

export async function checkoutTemplate(directory: string, commit?: string): Promise<string> {
  if (commit) {
    await execa('git', ['init', directory]);
    await execa('git', ['-C', directory, 'remote', 'add', 'origin', WEBIU_REPO]);
    try {
      await execa('git', ['-C', directory, 'fetch', '--depth=1', 'origin', commit]);
    } catch {
      throw new Error(`Could not fetch template commit ${commit}. Check your connection and whether the configured template repository still serves that commit.`);
    }
    await execa('git', ['-C', directory, 'checkout', '--detach', 'FETCH_HEAD']);
  } else {
    await execa('git', [
      'clone', '--branch', WEBIU_BRANCH, '--single-branch', '--depth=1', WEBIU_REPO, directory,
    ]);
  }

  const { stdout: actualCommit } = await execa('git', ['-C', directory, 'rev-parse', 'HEAD']);
  if (commit && actualCommit !== commit) {
    throw new Error(`Template checkout resolved to ${actualCommit}, expected ${commit}.`);
  }
  return actualCommit;
}

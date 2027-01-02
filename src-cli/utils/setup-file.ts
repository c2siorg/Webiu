import fs from 'fs-extra';
import { ALL_NAVBAR_SECTIONS, VERSION } from '../constants';

export const SETUP_FILENAME = 'webiu.setup.json';

export interface SetupChoices {
  orgName: string;
  orgType: string;
  githubOrg: string;
  dbStrategy: string;
  themeAccent: string;
  deployTarget: string;
  navbarSections: string[];
}

const publicName = /^[\p{L}\p{M}\p{N} ._()-]+$/u;
const githubName = /^[a-z\d](?:[a-z\d-]{0,38})$/i;
const navbarValues = ALL_NAVBAR_SECTIONS.map(({ value }) => value);

function validateChoices(value: SetupChoices): SetupChoices {
  const { orgName, orgType, githubOrg, dbStrategy, themeAccent, deployTarget, navbarSections } = value ?? {};
  // The current scaffold substitutes the display name into HTML, TypeScript and dotenv.
  if (typeof orgName !== 'string' || !orgName.trim() || !publicName.test(orgName)) {
    throw new Error('Setup orgName must use letters, numbers, spaces, periods, underscores, parentheses or hyphens.');
  }
  if (typeof githubOrg !== 'string' || !githubName.test(githubOrg)) {
    throw new Error('Setup githubOrg must be a GitHub organization or user name.');
  }
  if (!['opensource', 'nonprofit', 'startup', 'custom'].includes(orgType)) {
    throw new Error('Invalid setup orgType.');
  }
  if (!['docker-postgres', 'remote-postgres'].includes(dbStrategy)) {
    throw new Error('Invalid setup dbStrategy.');
  }
  if (!['#0052CC', '#10B981', '#7C3AED', '#EF4444', '#F59E0B', '#EC4899'].includes(themeAccent)) {
    throw new Error('Invalid setup themeAccent.');
  }
  if (!['render', 'railway', 'vercel-render', 'docker'].includes(deployTarget)) {
    throw new Error('Invalid setup deployTarget.');
  }
  if (
    !Array.isArray(navbarSections) ||
    navbarSections.some((section) => !navbarValues.includes(section)) ||
    navbarSections[0] !== 'home' ||
    new Set(navbarSections).size !== navbarSections.length
  ) {
    throw new Error('Invalid setup navbarSections.');
  }

  return { orgName, orgType, githubOrg, dbStrategy, themeAccent, deployTarget, navbarSections };
}

export async function readSetupFile(file: string) {
  const setup = await fs.readJson(file);
  if (setup?.schemaVersion !== 1) {
    throw new Error('Unsupported setup schemaVersion. Expected 1.');
  }
  if (setup.cliVersion !== VERSION) {
    throw new Error(`This setup file requires WebiU CLI ${setup.cliVersion ?? '(unspecified version)'}.`);
  }
  if (typeof setup.templateCommit !== 'string' || !/^[a-f0-9]{40}$/.test(setup.templateCommit)) {
    throw new Error('Setup templateCommit must be a full Git commit ID.');
  }

  return { templateCommit: setup.templateCommit as string, choices: validateChoices(setup.choices) };
}

export async function writeSetupFile(file: string, templateCommit: string, choices: SetupChoices) {
  await fs.writeJson(
    file,
    { schemaVersion: 1, cliVersion: VERSION, templateCommit, choices: validateChoices(choices) },
    { spaces: 2, flag: 'wx' },
  );
}

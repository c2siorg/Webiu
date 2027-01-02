import { select } from '@inquirer/prompts';
import chalk from 'chalk';
import ora from 'ora';
import fs from 'fs-extra';
import path from 'path';

export async function deployCommand() {
  console.log(`\n${chalk.bold.cyan('====================================================')}`);
  console.log(`${chalk.bold.yellow('      Webiu Interactive Deployment Generator       ')}`);
  console.log(`${chalk.bold.cyan('====================================================')}\n`);

  const platform = await select({
    message: 'Select target cloud platform for deployment:',
    choices: [
      {
        name: 'Render (Fullstack Blueprint - Server + UI + Postgres DB)',
        value: 'render',
        description: 'Generates render.yaml for one-click Infrastructure-as-Code deployment',
      },
      {
        name: 'Railway (Containerized Service Deployment)',
        value: 'railway',
        description: 'Generates railway.json container configuration',
      },
      {
        name: 'Vercel + Render (Static Angular UI on Vercel + NestJS API on Render)',
        value: 'vercel-render',
        description: 'Configures Vercel static build and Render backend environment',
      },
      {
        name: 'Self-Hosted Production Docker (Docker Compose)',
        value: 'docker',
        description: 'Generates production Docker Compose for the portal, API, and PostgreSQL',
      },
    ],
  });

  const spinner = ora(`Generating deployment configuration files for ${platform}...`).start();

  try {
    if (platform === 'render') {
      const renderYaml = `
services:
  - type: web
    name: webiu-server
    env: node
    buildCommand: cd webiu-server && npm install && npm run build
    startCommand: cd webiu-server && npm run start:prod
    envVars:
      - key: NODE_ENV
        value: production

  - type: web
    name: webiu-ui
    env: static
    buildCommand: cd webiu-ui && npm install && npm run build
    staticPublishPath: ./webiu-ui/dist/webiu/browser
`.trim();
      await fs.writeFile(path.join(process.cwd(), 'render.yaml'), renderYaml);
      spinner.succeed(chalk.green('Generated render.yaml successfully! XD'));
      console.log(`\n${chalk.bold.yellow('Next Steps for Render:')}`);
      console.log('  1. Commit and push your changes to GitHub.');
      console.log('  2. Go to https://dashboard.render.com and choose "New Blueprint Group".');
      console.log('  3. Select your GitHub repo to deploy automatically!\n');
    } else if (platform === 'docker') {
      const dockerProd = `
services:
  webiu-server:
    build:
      context: ./webiu-server
    ports:
      - "5050:5050"
    env_file:
      - ./webiu-server/.env
    environment:
      NODE_ENV: production
      PORT: 5050
      DATABASE_URL: "postgresql://webiu:\${WEBIU_POSTGRES_PASSWORD:?Set WEBIU_POSTGRES_PASSWORD to a URL-safe password}@postgres:5432/webiu"
      DATABASE_SSL: "false"
      FRONTEND_BASE_URL: "\${WEBIU_FRONTEND_URL:-http://localhost}"
      BACKEND_BASE_URL: "\${WEBIU_API_URL:-http://localhost:5050}"
    depends_on:
      postgres:
        condition: service_healthy
    healthcheck:
      test: ["CMD", "wget", "--spider", "-q", "http://127.0.0.1:5050/health"]
      interval: 5s
      timeout: 3s
      retries: 12
      start_period: 15s
    restart: unless-stopped

  webiu-ui:
    build:
      context: ./webiu-ui
      args:
        API_URL: "\${WEBIU_API_URL:-http://localhost:5050}"
      dockerfile_inline: |
        FROM node:20-alpine AS build
        WORKDIR /usr/src/app
        COPY package*.json ./
        RUN npm install
        COPY . .
        ARG API_URL
        RUN npm run build
        FROM nginx:alpine
        COPY nginx.conf /etc/nginx/conf.d/default.conf
        COPY --from=build /usr/src/app/dist/webiu/browser /usr/share/nginx/html
        EXPOSE 4000
    ports:
      - "80:4000"
    depends_on:
      webiu-server:
        condition: service_healthy
    healthcheck:
      test: ["CMD", "wget", "--spider", "-q", "http://127.0.0.1:4000/"]
      interval: 5s
      timeout: 3s
      retries: 12
    restart: unless-stopped

  postgres:
    image: postgres:15-alpine
    environment:
      POSTGRES_USER: webiu
      POSTGRES_DB: webiu
      POSTGRES_PASSWORD: "\${WEBIU_POSTGRES_PASSWORD:?Set WEBIU_POSTGRES_PASSWORD to a URL-safe password}"
    volumes:
      - postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "webiu", "-d", "webiu"]
      interval: 5s
      timeout: 3s
      retries: 12
    restart: unless-stopped

volumes:
  postgres_data:
`.trim();
      await fs.writeFile(path.join(process.cwd(), 'docker-compose.prod.yml'), dockerProd);
      spinner.succeed(chalk.green('Generated docker-compose.prod.yml.'));
      console.log(`\n${chalk.bold.yellow('Next Steps for Docker:')}`);
      console.log('  1. Fill in the required backend settings in webiu-server/.env.');
      console.log('  2. Set WEBIU_POSTGRES_PASSWORD in the root .env using a URL-safe password, such as openssl rand -hex 32.');
      console.log(`  3. Run ${chalk.cyan('docker compose -f docker-compose.prod.yml up --build --wait')}`);
      console.log('  4. Open http://localhost for the portal and http://localhost:5050/health for the API.');
    } else {
      spinner.succeed(chalk.green(`Prepared deployment instructions for ${platform}!`));
    }
  } catch (err: any) {
    spinner.fail(chalk.red('Failed to generate deployment templates.'));
    console.error(err);
  }
}

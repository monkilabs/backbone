import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FRAMEWORK_DEV_PORTS, type CliOptions } from '../types.js';

export async function generateCypress(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const cypressDir = join(outDir, 'cypress');
  const e2eDir = join(cypressDir, 'e2e');
  const supportDir = join(cypressDir, 'support');

  await mkdir(e2eDir, { recursive: true });
  await mkdir(supportDir, { recursive: true });

  await writeFile(
    join(cypressDir, 'cypress.config.ts'),
    `import { defineConfig } from 'cypress';

export default defineConfig({
  e2e: {
    baseUrl: 'http://localhost:${FRAMEWORK_DEV_PORTS[options.framework]}',
    specPattern: 'cypress/e2e/**/*.cy.ts',
    supportFile: 'cypress/support/e2e.ts',
    video: false,
    screenshotOnRunFailure: true,
    setupNodeEvents(_on, _config) {
      // implement node event listeners here
    },
  },
});
`,
    'utf8',
  );

  await writeFile(
    join(cypressDir, 'tsconfig.json'),
    JSON.stringify(
      {
        extends: '../tsconfig.base.json',
        include: ['**/*.ts'],
        exclude: ['node_modules'],
        compilerOptions: {
          types: ['cypress'],
        },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  await writeFile(
    join(e2eDir, 'home.cy.ts'),
    `describe('Home page', () => {
  it('loads successfully', () => {
    cy.visit('/');
    cy.get('h1').should('exist');
  });

  it('has correct title', () => {
    cy.visit('/');
    cy.title().should('not.be.empty');
  });
});
`,
    'utf8',
  );

  await writeFile(
    join(supportDir, 'commands.ts'),
    `// Custom Cypress commands
// See: https://docs.cypress.io/api/cypress-api/custom-commands

// Example:
// Cypress.Commands.add('login', (email: string, password: string) => {
//   cy.visit('/login');
//   cy.get('[data-testid=email]').type(email);
//   cy.get('[data-testid=password]').type(password);
//   cy.get('[type=submit]').click();
// });

export {};
`,
    'utf8',
  );

  await writeFile(
    join(supportDir, 'e2e.ts'),
    `// This file is processed and loaded automatically before test files.
// See: https://docs.cypress.io/guides/core-concepts/writing-and-organizing-tests#Support-file

import './commands';
`,
    'utf8',
  );
}
